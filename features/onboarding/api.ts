"use client";
/** Tiny JSON fetch helper for Goose API routes. Throws ApiError with the server's message. */
export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error?.code ?? "internal", data?.error?.message ?? "Something went wrong", res.status);
  return data as T;
}

export type SessionInfo = {
  actor: { kind: "profile"; profileId: string } | { kind: "guest"; guestId: string } | null;
  needsProfile: boolean;
  hasGuestSession: boolean;
  profile: null | {
    id: string; displayName: string; bio: string; interests: string[]; goals: string;
    instagramHandle: string | null; discoverable: boolean; deliveryOptIn: boolean; isFixture: boolean;
  };
  devMode: boolean;
  /** Names offered as one-tap demo sign-ins on the login page (hosted demo only). */
  demoAccounts?: string[];
  /** On the demo, an invite guest replies without an email code. */
  demoGuest?: boolean;
};

export const getSession = () => api<SessionInfo>("/api/auth/session");
