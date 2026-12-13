import { useEffect, useRef, useState } from "react";
import { useAuth } from "../useAuth";

declare global {
  interface Window {
    google?: any;
  }
}

function loadGoogle(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("couldn't load Google sign-in"));
    document.head.appendChild(s);
  });
}

function GoogleButton({ clientId }: { clientId: string }) {
  const { signInWithGoogle } = useAuth();
  const box = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadGoogle()
      .then(() => {
        if (cancelled || !box.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (r: { credential: string }) => signInWithGoogle(r.credential).catch((e) => setErr(e.message)),
        });
        window.google.accounts.id.renderButton(box.current, { theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular" });
      })
      .catch((e) => setErr(e.message));
    return () => {
      cancelled = true;
    };
  }, [clientId, signInWithGoogle]);

  return (
    <div>
      <div ref={box} />
      {err && <p className="mt-2 text-sm text-fault">{err}</p>}
    </div>
  );
}

function DevLogin() {
  const { devSignIn } = useAuth();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) devSignIn(name.trim()).catch((x) => setErr(x.message));
      }}
    >
      <input className="field sm:max-w-56" placeholder="Name" aria-label="Name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <button className="btn btn-quiet" type="submit">Sign in for testing</button>
      {err && <p className="text-sm text-fault">{err}</p>}
    </form>
  );
}

/** Google sign-in when the server has a client id, plus a local-only test login in dev. */
export function SignIn() {
  const { config } = useAuth();
  if (!config.googleClientId && !config.devLogin) return <p className="text-dim">Sign-in isn't set up on this server.</p>;
  return (
    <div className="flex flex-col gap-4">
      {config.googleClientId && <GoogleButton clientId={config.googleClientId} />}
      {config.devLogin && <DevLogin />}
    </div>
  );
}

export function SignInGate({ why, title = "Sign in" }: { why: string; title?: string }) {
  return (
    <section className="card p-5">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mb-4 mt-1 text-dim">{why}</p>
      <SignIn />
    </section>
  );
}

/** Shown to someone playing as a guest: their scores are safe on this device until they sign in, and come with them. */
export function GuestCard() {
  return (
    <SignInGate
      title="You're playing as a guest"
      why="Your scores are saved on this device. Sign in to keep them on every device, join leagues and add friends. Everything you've played comes with you."
    />
  );
}
