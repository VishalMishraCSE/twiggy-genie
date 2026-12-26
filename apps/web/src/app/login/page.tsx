"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ApiClientError, apiFetch } from "@/lib/api";
import type { SafeUser } from "@/lib/types";

const DEMO_USERS = [
  { diet: "veg", email: "demo.veg@twiggy.local", label: "Veg · Bengaluru · no peanut" },
  { diet: "jain", email: "demo.jain@twiggy.local", label: "Jain · Mumbai · no gluten" },
  { diet: "eggetarian", email: "demo.egg@twiggy.local", label: "Eggetarian · Delhi · no shellfish" },
  { diet: "nonveg", email: "demo.nonveg@twiggy.local", label: "Non-Veg · Hyderabad · no dairy" },
];

export default function LoginPage() {
  const router = useRouter();
  const { setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submitLogin = async (loginEmail: string, loginPassword: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ user: SafeUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setUser(res.user);
      router.push("/");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to log in.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-10">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h1 className="font-display text-xl font-bold text-[var(--text)]">Log in to Twiggy Genie</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          New here?{" "}
          <Link href="/signup" className="font-medium text-[var(--plum-text)] hover:underline">
            Create an account
          </Link>
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitLogin(email, password);
          }}
          className="mt-5 space-y-4"
        >
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-[var(--text-muted)]">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-medium text-[var(--text-muted)]">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-[var(--chilli-soft)] p-2 text-xs font-medium text-[var(--chilli-text)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Log in"}
          </button>
        </form>

        <div className="mt-6 border-t border-[var(--border)] pt-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            Try a seeded demo account (dummy data):
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2">
            {DEMO_USERS.map((d) => (
              <button
                key={d.email}
                type="button"
                disabled={busy}
                onClick={() => void submitLogin(d.email, "TwiggyDemo123!")}
                className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-left text-xs transition hover:border-[var(--accent)]"
              >
                <span className="font-semibold uppercase text-[var(--leaf-text)]">{d.diet}</span>
                <span className="text-[var(--text)]">{d.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
