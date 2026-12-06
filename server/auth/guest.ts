/**
 * Verified guest sessions (spec §6, §14): a recipient can read an invite with no
 * account, but needs a verified guest session to reply. Guests can later
 * upgrade to a full profile without losing their conversations.
 *
 * Verification is email OTP. The verifier is pluggable:
 *   - DevGuestVerifier: in-memory codes, returned to the caller (dev and tests only)
 *   - SupabaseEmailOtpVerifier: Supabase Auth sends and checks the code
 * Goose never stores the raw email, only an HMAC of it (`verified_contact_hash`).
 */
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { GuestSession } from "@/shared/contracts";
import { fail } from "./errors";
import { hashContact, hashToken, newNumericCode, safeEqual } from "./tokens";

export const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(254));

const parseEmail = (raw: string) => {
  const r = Email.safeParse(raw);
  return r.success ? r.data : fail("invalid", "Enter a valid email address");
};

export type GuestRecord = GuestSession & { contactHash: string };

export interface GuestSessionRepo {
  get(id: string): Promise<GuestRecord | null>;
  findByContactHash(hash: string): Promise<GuestRecord | null>;
  /** Guest sessions that were upgraded to this profile (their conversations follow the profile). */
  findUpgradedTo(profileId: string): Promise<GuestRecord[]>;
  insert(row: GuestRecord): Promise<GuestRecord>;
  update(id: string, patch: Partial<Pick<GuestRecord, "verifiedAt" | "upgradedProfileId">>): Promise<GuestRecord>;
}

export class InMemoryGuestSessionRepo implements GuestSessionRepo {
  private rows = new Map<string, GuestRecord>();
  async get(id: string) {
    return this.rows.get(id) ?? null;
  }
  async findByContactHash(hash: string) {
    return [...this.rows.values()].find((r) => r.contactHash === hash) ?? null;
  }
  async findUpgradedTo(profileId: string) {
    return [...this.rows.values()].filter((r) => r.upgradedProfileId === profileId);
  }
  async insert(row: GuestRecord) {
    this.rows.set(row.id, row);
    return row;
  }
  async update(id: string, patch: Partial<Pick<GuestRecord, "verifiedAt" | "upgradedProfileId">>) {
    const row = this.rows.get(id);
    if (!row) return fail("not_found", "guest session not found");
    const next = { ...row, ...patch };
    this.rows.set(id, next);
    return next;
  }
}

export interface GuestVerifier {
  readonly kind: "dev" | "supabase_email_otp";
  /** Sends a code. `devCode` is only ever returned by the dev verifier. */
  send(email: string): Promise<{ devCode?: string }>;
  check(email: string, code: string): Promise<boolean>;
}

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

/** Dev/test only: keeps codes in memory and hands them back so the flow works without email. */
export class DevGuestVerifier implements GuestVerifier {
  readonly kind = "dev" as const;
  private pending = new Map<string, { codeHash: string; expiresAt: number; attempts: number }>();
  constructor(private now: () => Date = () => new Date()) {}

  async send(email: string) {
    const code = newNumericCode();
    this.pending.set(email, { codeHash: hashToken(code), expiresAt: this.now().getTime() + CODE_TTL_MS, attempts: 0 });
    return { devCode: code };
  }

  async check(email: string, code: string) {
    const p = this.pending.get(email);
    if (!p || this.now().getTime() > p.expiresAt) return false;
    if (p.attempts >= MAX_ATTEMPTS) return fail("rate_limited", "too many attempts; request a new code");
    p.attempts++;
    const ok = safeEqual(p.codeHash, hashToken(code.trim()));
    if (ok) this.pending.delete(email);
    return ok;
  }
}

/** Production: Supabase Auth emails a one-time code and verifies it. */
export class SupabaseEmailOtpVerifier implements GuestVerifier {
  readonly kind = "supabase_email_otp" as const;
  constructor(
    private url: string,
    private anonKey: string,
  ) {}

  private client() {
    return createClient(this.url, this.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async send(email: string) {
    const { error } = await this.client().auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) fail("invalid", "could not send a code to that address");
    return {};
  }

  async check(email: string, code: string) {
    const { error } = await this.client().auth.verifyOtp({ email, token: code.trim(), type: "email" });
    return !error;
  }
}

export type GuestServiceDeps = {
  repo: GuestSessionRepo;
  verifier: GuestVerifier;
  contactSecret: string;
  now?: () => Date;
  newId?: () => string;
};

export class GuestService {
  private now: () => Date;
  private newId: () => string;
  constructor(private deps: GuestServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
  }

  async start(rawEmail: string): Promise<{ devCode?: string }> {
    const email = parseEmail(rawEmail);
    return this.deps.verifier.send(email);
  }

  /** Verifies the code and returns the guest session. The same email gets the same guest back. */
  async verify(rawEmail: string, code: string): Promise<GuestRecord> {
    const email = parseEmail(rawEmail);
    if (!/^\d{6}$/.test(code.trim())) fail("invalid", "enter the 6-digit code");
    const ok = await this.deps.verifier.check(email, code);
    if (!ok) fail("invalid", "that code didn't match or has expired");
    const contactHash = hashContact(this.deps.contactSecret, email);
    const now = this.now().toISOString();
    const existing = await this.deps.repo.findByContactHash(contactHash);
    if (existing) return this.deps.repo.update(existing.id, { verifiedAt: now });
    return this.deps.repo.insert({
      id: this.newId(),
      contactHash,
      verificationMethod: "email_otp",
      verifiedAt: now,
      upgradedProfileId: null,
      createdAt: now,
    });
  }

  /**
   * Demo only (Wajeeh, 2026-12-06): a guest session with no email code, so a judge's phone can reply in
   * one tap. The route allows it only on the hosted demo or in dev (`demoGuestAllowed`). Each call is a new,
   * unlinked guest; the column records email_otp because the schema allows nothing else.
   */
  async startDemo(): Promise<GuestRecord> {
    const id = this.newId();
    const now = this.now().toISOString();
    return this.deps.repo.insert({
      id,
      contactHash: hashContact(this.deps.contactSecret, `demo-guest:${id}`),
      verificationMethod: "email_otp",
      verifiedAt: now,
      upgradedProfileId: null,
      createdAt: now,
    });
  }

  async get(guestId: string) {
    return this.deps.repo.get(guestId);
  }

  /** Links a guest to a full profile. Conversations stay where they are; membership follows the link. */
  async upgrade(guestId: string, profileId: string) {
    const g = await this.deps.repo.get(guestId);
    if (!g || !g.verifiedAt) return fail("not_found", "guest session not found");
    if (g.upgradedProfileId && g.upgradedProfileId !== profileId) return fail("conflict", "guest already upgraded to another profile");
    return this.deps.repo.update(guestId, { upgradedProfileId: profileId });
  }
}
