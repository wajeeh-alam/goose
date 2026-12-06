"use client";
import { useState } from "react";
import { LakeScene } from "@/features/invite/LakeScene";
import { api, type SessionInfo } from "./api";
import { ProfileForm } from "./ProfileForm";
import { SignIn, supabaseInBrowser } from "./SignIn";

/**
 * The login page at `/` for anyone not signed in: the sunset lake behind a paper card with
 * email sign-in (a one-time code) and, on the hosted demo, one-tap demo accounts. A Supabase
 * user without a profile finishes their profile here. Guests who replied by invite land here
 * too: their chats stay on the invite page until they make an account.
 */
export function LoginScreen({ session, onSignedIn }: { session: SessionInfo; onSignedIn: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canEmail = !!supabaseInBrowser();
  const demo = session.demoAccounts ?? [];

  async function demoLogin(name: string) {
    setBusy(name);
    setError(null);
    try {
      await api("/api/auth/demo-login", { method: "POST", body: { name } });
      onSignedIn();
    } catch {
      setError("Couldn't sign in to that demo account.");
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 overflow-y-auto">
      <LakeScene onDock />
      <main className="relative mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
        <h1 className="scene-text text-center font-display text-6xl">Goose</h1>
        <p className="scene-text mt-1 text-center text-lg">Good people are closer than you think.</p>

        <section className="paper mt-6 rounded-3xl px-6 py-6 text-ui-ink">
          {session.needsProfile ? (
            <>
              <h2 className="font-display text-2xl">Tell Goose about you</h2>
              <p className="mt-1 text-sm text-ui-muted">Your friends see this when Goose finds people for them.</p>
              <div className="mt-4">
                <ProfileForm onSaved={onSignedIn} submitLabel="Create my Goose account" />
              </div>
            </>
          ) : (
            <>
              <h2 className="font-display text-2xl">Sign in</h2>
              {canEmail ? (
                <>
                  <p className="mb-3 mt-1 text-sm text-ui-muted">We&apos;ll email you a six-digit code. New here? The same code makes your account.</p>
                  <SignIn onSignedIn={onSignedIn} />
                </>
              ) : (
                !demo.length && <p className="mt-1 text-sm text-ui-muted">Sign-in isn&apos;t configured on this server.</p>
              )}

              {demo.length > 0 && (
                <div className={canEmail ? "mt-6 border-t border-ui-muted/20 pt-5" : "mt-3"}>
                  <h3 className="font-display text-lg">Demo accounts</h3>
                  <p className="mt-0.5 text-sm text-ui-muted">Sample people on a labeled demo network. One tap, no email.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {demo.map((name, i) => (
                      <button
                        key={name}
                        type="button"
                        disabled={!!busy}
                        onClick={() => demoLogin(name)}
                        className={`paper-btn ${i === 0 ? "paper-btn-teal" : "paper-btn-cream"} px-4 py-2 text-sm disabled:opacity-60`}
                      >
                        {busy === name ? "Signing in…" : name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

/** Signs this browser out (Goose cookies and Supabase) and returns to the login page. */
export function SignOutLink() {
  return (
    <button
      type="button"
      className="text-sm text-ui-muted underline underline-offset-2 hover:text-ui-ink focus-visible:outline-deep-water"
      onClick={async () => {
        await api("/api/auth/signout", { method: "POST", body: {} }).catch(() => {});
        await supabaseInBrowser()?.auth.signOut().catch(() => {});
        window.location.assign("/");
      }}
    >
      Sign out
    </button>
  );
}
