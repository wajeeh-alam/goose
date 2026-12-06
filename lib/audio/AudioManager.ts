/**
 * Shared audio manager (W1, spec §4 "Sound design").
 *
 * - Separate SFX and ambient channels under a master gain; visible mute with a persisted preference.
 * - Never autoplays: nothing sounds until `unlock()` runs inside a user gesture.
 * - Cues are synthesized with Web Audio (original sounds, nothing to preload).
 * - Ambience is the looped music track at MUSIC_URL (public/audio/music.mp3, licensed by the team,
 *   Wajeeh 2026-12-06) on the ambient channel; without the file it falls back to the synthesized lake.
 * - Rate-limited per cue, deduplicated by canonical event id, ambience paused while the tab is hidden.
 * - Every failure is swallowed: sound must never block an interaction. Visual equivalents live in the scene.
 *
 * Ownership of cues (spec): Wajeeh = listening/release/water/expiry; James = reply/envelope/friendship;
 * Lucas = research. All are available here so lanes share one mixer.
 */

export const CUES = ["listen", "release", "research", "researchDone", "arrival", "envelope", "friendship", "expiry"] as const;
export type Cue = (typeof CUES)[number];

const MIN_INTERVAL_MS: Record<Cue, number> = {
  listen: 6000, release: 1500, research: 2500, researchDone: 1200, arrival: 2000, envelope: 800, friendship: 1500, expiry: 3000,
};

const MUTE_KEY = "goose.audio.muted";
/** Background music, looped while sound is on. Missing file → the synthesized lake instead. */
export const MUSIC_URL = "/audio/music.mp3";
const MUSIC_LEVEL = 0.45;
const SEEN_CAP = 300;

type Listener = () => void;

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private ambient: GainNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastPlayed = new Map<Cue, number>();
  private seenEvents: string[] = [];
  private listeners = new Set<Listener>();
  private muted: boolean;
  private ambienceWanted = false;
  private music: HTMLAudioElement | null = null;
  private musicFailed = false;
  private musicPlaying = false;
  private musicStopToken = 0;
  private visibilityBound = false;

  constructor(private storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()) {
    this.muted = this.storage?.getItem(MUTE_KEY) === "1";
  }

  get isMuted() {
    return this.muted;
  }
  get isUnlocked() {
    return this.ctx !== null && this.ctx.state === "running";
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Call from a click/keydown handler. Safe to call repeatedly. */
  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const Ctor = typeof window !== "undefined" ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
        if (!Ctor) return false;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.8;
        this.master.connect(this.ctx.destination);
        this.sfx = this.ctx.createGain();
        this.sfx.gain.value = 0.7;
        this.sfx.connect(this.master);
        this.ambient = this.ctx.createGain();
        this.ambient.gain.value = 0;
        this.ambient.connect(this.master);
        this.noise = makeNoise(this.ctx);
        this.bindVisibility();
      }
      if (this.ctx.state === "suspended") await this.ctx.resume();
      if (this.ambienceWanted) this.startAmbience();
      this.emit();
      return this.ctx.state === "running";
    } catch {
      return false;
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    try {
      this.storage?.setItem(MUTE_KEY, muted ? "1" : "0");
    } catch {
      /* storage may be unavailable */
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.05);
    this.emit();
  }

  /**
   * Plays a cue. Pass the canonical event id when the cue is caused by an event, so a
   * reconnect replay never plays it twice.
   */
  play(cue: Cue, eventId?: string): boolean {
    try {
      if (eventId && this.seenEvents.includes(eventId)) return false;
      if (this.muted || !this.ctx || !this.sfx || this.ctx.state !== "running") return false;
      const now = performance.now();
      if (now - (this.lastPlayed.get(cue) ?? -Infinity) < MIN_INTERVAL_MS[cue]) return false;
      this.lastPlayed.set(cue, now);
      SYNTH[cue](this.ctx, this.sfx, this.noise!);
      // Only a cue that actually played uses up its event id; replays are marked via markSeen().
      if (eventId) this.seenEvents = [...this.seenEvents, eventId].slice(-SEEN_CAP);
      return true;
    } catch {
      return false;
    }
  }

  /** Marks event ids as already heard (e.g. replayed history on page load) without playing them. */
  markSeen(eventIds: string[]) {
    this.seenEvents = [...new Set([...this.seenEvents, ...eventIds])].slice(-SEEN_CAP);
  }

  setAmbience(on: boolean) {
    this.ambienceWanted = on;
    if (on) this.startAmbience();
    else this.stopAmbience();
  }

  private startAmbience() {
    if (!this.musicFailed && this.startMusic()) return;
    this.startLake();
  }

  /** Loops the music track through the ambient channel, so mute and fades still apply. */
  private startMusic(): boolean {
    const { ctx, ambient } = this;
    if (!ctx || !ambient || typeof Audio === "undefined" || ctx.state !== "running") return false;
    if (typeof document !== "undefined" && document.hidden) return true;
    if (this.musicPlaying) return true;
    try {
      if (!this.music) {
        const a = new Audio(MUSIC_URL);
        a.loop = true;
        a.preload = "auto";
        a.addEventListener("error", () => {
          this.musicFailed = true;
          this.musicPlaying = false;
          this.music = null;
          if (this.ambienceWanted) this.startLake();
        });
        ctx.createMediaElementSource(a).connect(ambient);
        this.music = a;
      }
      this.musicStopToken++;
      this.musicPlaying = true;
      ambient.gain.cancelScheduledValues(ctx.currentTime);
      ambient.gain.setTargetAtTime(MUSIC_LEVEL, ctx.currentTime, 0.8);
      void this.music.play().catch(() => {
        this.musicPlaying = false;
      });
      return true;
    } catch {
      this.musicFailed = true;
      return false;
    }
  }

  private startLake() {
    const { ctx, ambient, noise } = this;
    if (!ctx || !ambient || !noise || this.ambientSource || ctx.state !== "running") return;
    if (typeof document !== "undefined" && document.hidden) return;
    try {
      // Lake lapping: soft low-passed noise with a slow swell.
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 420;
      const swell = ctx.createGain();
      swell.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.35;
      lfo.connect(lfoGain).connect(swell.gain);
      src.connect(lp).connect(swell).connect(ambient);
      src.start();
      lfo.start();
      ambient.gain.setTargetAtTime(0.12, ctx.currentTime, 1.2);
      this.ambientSource = src;
      src.onended = () => lfo.stop();
    } catch {
      /* ignore */
    }
  }

  private stopAmbience() {
    const { ctx, ambient } = this;
    if (ctx && ambient && this.music && this.musicPlaying) {
      this.musicPlaying = false;
      const token = ++this.musicStopToken;
      const music = this.music;
      try {
        ambient.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
      } catch {
        /* ignore */
      }
      setTimeout(() => token === this.musicStopToken && music.pause(), 1200);
    }
    if (!ctx || !ambient || !this.ambientSource) return;
    const src = this.ambientSource;
    this.ambientSource = null;
    try {
      ambient.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
      src.stop(ctx.currentTime + 1.2);
    } catch {
      /* ignore */
    }
  }

  private bindVisibility() {
    if (this.visibilityBound || typeof document === "undefined") return;
    this.visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stopAmbience();
      else if (this.ambienceWanted) this.startAmbience();
    });
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function makeNoise(ctx: AudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    // Brown-ish noise: warmer than white.
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  return buf;
}

// ── Synthesized cues ─────────────────────────────────────────────────────────
type Synth = (ctx: AudioContext, out: AudioNode, noise: AudioBuffer) => void;

function env(ctx: AudioContext, g: GainNode, t: number, attack: number, peak: number, release: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
}

/** A soft, friendly honk: two detuned saws through a nasal band-pass, with a pitch dip. */
function honk(ctx: AudioContext, out: AudioNode, t: number, base = 330, len = 0.22, peak = 0.22) {
  const g = ctx.createGain();
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1150;
  bp.Q.value = 2.2;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2600;
  for (const detune of [-9, 11]) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.detune.value = detune;
    o.frequency.setValueAtTime(base * 1.08, t);
    o.frequency.exponentialRampToValueAtTime(base * 0.86, t + len);
    o.connect(bp);
    o.start(t);
    o.stop(t + len + 0.05);
  }
  bp.connect(lp).connect(g).connect(out);
  env(ctx, g, t, 0.02, peak, len);
}

function noiseBurst(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, t: number, o: { type: BiquadFilterType; freq: number; q?: number; len: number; peak: number; sweepTo?: number }) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 1 + Math.random() * 0.3;
  const f = ctx.createBiquadFilter();
  f.type = o.type;
  f.frequency.setValueAtTime(o.freq, t);
  if (o.sweepTo) f.frequency.exponentialRampToValueAtTime(o.sweepTo, t + o.len);
  f.Q.value = o.q ?? 0.8;
  const g = ctx.createGain();
  src.connect(f).connect(g).connect(out);
  env(ctx, g, t, 0.01, o.peak, o.len);
  src.start(t, Math.random());
  src.stop(t + o.len + 0.05);
}

function tone(ctx: AudioContext, out: AudioNode, t: number, freq: number, len: number, peak: number, type: OscillatorType = "sine") {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  o.connect(g).connect(out);
  env(ctx, g, t, 0.015, peak, len);
  o.start(t);
  o.stop(t + len + 0.05);
}

function rustle(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, t: number) {
  for (let i = 0; i < 5; i++) noiseBurst(ctx, out, noise, t + i * 0.045 + Math.random() * 0.02, { type: "bandpass", freq: 3200 + Math.random() * 1800, q: 1.4, len: 0.05, peak: 0.12 });
}

const SYNTH: Record<Cue, Synth> = {
  // Tiny inquisitive chirp: a short, rising honk.
  listen: (ctx, out) => {
    const t = ctx.currentTime;
    honk(ctx, out, t, 420, 0.11, 0.12);
  },
  // Paper rustle, playful honk, small splash.
  release: (ctx, out, noise) => {
    const t = ctx.currentTime;
    rustle(ctx, out, noise, t);
    honk(ctx, out, t + 0.28, 330, 0.2, 0.2);
    honk(ctx, out, t + 0.52, 300, 0.16, 0.16);
    noiseBurst(ctx, out, noise, t + 0.85, { type: "lowpass", freq: 1800, sweepTo: 300, len: 0.45, peak: 0.25 });
  },
  // Soft paddle.
  research: (ctx, out, noise) => {
    const t = ctx.currentTime;
    noiseBurst(ctx, out, noise, t, { type: "bandpass", freq: 600, sweepTo: 350, q: 1.2, len: 0.3, peak: 0.08 });
  },
  // Delicate chime for an island actually finishing.
  researchDone: (ctx, out) => {
    const t = ctx.currentTime;
    tone(ctx, out, t, 1318.5, 0.6, 0.05);
  },
  // The signature: a distinctive two-part honk and a soft wake.
  arrival: (ctx, out, noise) => {
    const t = ctx.currentTime;
    noiseBurst(ctx, out, noise, t, { type: "lowpass", freq: 900, sweepTo: 400, len: 0.7, peak: 0.12 });
    honk(ctx, out, t + 0.15, 350, 0.18, 0.22);
    honk(ctx, out, t + 0.4, 440, 0.24, 0.24);
  },
  // Gentle paper unfolding.
  envelope: (ctx, out, noise) => rustle(ctx, out, noise, ctx.currentTime),
  // Brief warm two-note chime.
  friendship: (ctx, out) => {
    const t = ctx.currentTime;
    tone(ctx, out, t, 659.25, 0.35, 0.09, "triangle");
    tone(ctx, out, t + 0.16, 987.77, 0.5, 0.08, "triangle");
  },
  // Quiet ripple; never punitive.
  expiry: (ctx, out) => {
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(330, t);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.9);
    const g = ctx.createGain();
    o.connect(g).connect(out);
    env(ctx, g, t, 0.2, 0.04, 0.9);
    o.start(t);
    o.stop(t + 1.2);
  },
};
