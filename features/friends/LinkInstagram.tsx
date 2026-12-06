"use client";
import { useEffect, useState } from "react";
import { getSession } from "@/features/onboarding/api";

type ImportOk = { handle: string; firstDegree: number; complete: boolean; persisted: boolean; limitations: string[] };
type Mode = "export" | "manual";

/** The import route answers `{ error, message }`; read either shape. */
async function postImport(body: unknown): Promise<ImportOk> {
  const res = await fetch("/api/social/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data?.message === "string" ? data.message : data?.error === "invalid_import" ? "That doesn't look like an Instagram export." : "Couldn't link Instagram.";
    throw new Error(msg);
  }
  return data as ImportOk;
}

/** Reads Instagram "Download your information" JSON files: followers_*.json and following.json. */
async function readExport(files: FileList) {
  const followers: unknown[] = [];
  const following: unknown[] = [];
  for (const f of Array.from(files)) {
    const json: unknown = JSON.parse(await f.text());
    const list = Array.isArray(json) ? json : json && typeof json === "object" ? Object.values(json).filter(Array.isArray).flat() : [];
    if (/following/i.test(f.name)) following.push(...list);
    else if (/follower/i.test(f.name)) followers.push(...list);
  }
  return { followers, following };
}

/**
 * Link your Instagram (spec §5.0): your mutual follows become observed, unverified edges that
 * discovery can route through, so a new user has a second-degree network on day one.
 * Only your own data: an export file or names you type. Never a password or cookie.
 */
export function LinkInstagram() {
  const [handle, setHandle] = useState("");
  const [mode, setMode] = useState<Mode>("export");
  const [files, setFiles] = useState<FileList | null>(null);
  const [names, setNames] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportOk | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSession()
      .then((s) => setHandle((h) => h || (s.profile?.instagramHandle ?? "").replace(/^@/, "")))
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const clean = handle.trim().replace(/^@/, "");
      if (mode === "export") {
        if (!files?.length) throw new Error("Choose your followers and following files.");
        const { followers, following } = await readExport(files);
        if (!followers.length || !following.length) throw new Error("Pick both files: followers_1.json and following.json.");
        setResult(await postImport({ source: "export", handle: clean, followers, following }));
      } else {
        const usernames = names.split(/[\s,]+/).map((n) => n.replace(/^@/, "")).filter(Boolean);
        if (!usernames.length) throw new Error("Type at least one username.");
        setResult(await postImport({ source: "manual", handle: clean, usernames }));
      }
    } catch (err) {
      setError(err instanceof SyntaxError ? "Those files aren't JSON. Choose the JSON export." : err instanceof Error ? err.message : "Couldn't link Instagram.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="paper space-y-2 rounded-xl p-3" aria-label="Link your Instagram">
      <h3 className="font-display text-base">Link your Instagram</h3>
      <p className="text-ui-muted">
        People you follow who follow you back become routes Goose can ask through, even if they aren&apos;t on Goose. We never ask for your password.
      </p>
      <label className="block">
        <span className="text-xs text-ui-muted">Your Instagram username</span>
        <input value={handle} onChange={(e) => setHandle(e.target.value)} required maxLength={31} placeholder="yourname" autoComplete="off" className="paper-field mt-0.5 w-full rounded-full px-3 py-1.5" />
      </label>
      <div className="flex gap-1.5" role="radiogroup" aria-label="How to add your mutuals">
        {(["export", "manual"] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`paper-chip rounded-full px-3 py-1 text-xs ${mode === m ? "font-semibold" : "text-ui-muted"}`}>
            {m === "export" ? "Upload my export" : "Type names"}
          </button>
        ))}
      </div>
      {mode === "export" ? (
        <div className="space-y-1">
          <p className="text-xs text-ui-muted">
            Instagram → Settings → Your activity → Download your information → choose JSON, &quot;Followers and following&quot;. Then pick <code>followers_1.json</code> and <code>following.json</code>.
          </p>
          <input type="file" accept="application/json,.json" multiple onChange={(e) => setFiles(e.target.files)} className="block w-full text-xs" aria-label="Instagram export files" />
        </div>
      ) : (
        <label className="block">
          <span className="text-xs text-ui-muted">Usernames of friends who follow you back (up to 200)</span>
          <textarea value={names} onChange={(e) => setNames(e.target.value)} rows={3} placeholder="sunny.wu, bigmanvu, …" className="paper-field mt-0.5 w-full rounded-xl px-3 py-1.5" />
        </label>
      )}
      <button className="paper-btn paper-btn-teal px-3.5 py-1.5" disabled={busy || !handle.trim()}>
        {busy ? "Linking…" : "Link Instagram"}
      </button>
      {result && (
        <div role="status" className="paper-flat space-y-0.5 rounded-lg px-3 py-2 text-xs">
          <p>
            Linked @{result.handle}: {result.firstDegree} mutual{result.firstDegree === 1 ? "" : "s"} saved as routes{result.complete ? "" : " (partial list)"}.
          </p>
          {result.limitations.map((l) => (
            <p key={l} className="text-ui-muted">{l}</p>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-800">{error}</p>}
    </form>
  );
}
