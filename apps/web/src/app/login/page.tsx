"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthBackdrop } from "@/components/AuthBackdrop";
import { useAuth } from "@/components/AuthProvider";
import { IconEye } from "@/components/Icons";
import { ApiClientError, apiFetch } from "@/lib/api";
import { formatDiet } from "@/lib/format";
import type { SafeUser } from "@/lib/types";

const DEMO_USERS = [
  { diet: "veg", badge: "border-[var(--leaf)]/50 bg-[var(--leaf-soft)] text-[var(--leaf-text)]", email: "demo.veg@twiggy.local", label: "Veg · Bengaluru · no peanut" },
  { diet: "jain", badge: "border-[var(--leaf)]/50 bg-[var(--leaf-soft)] text-[var(--leaf-text)]", email: "demo.jain@twiggy.local", label: "Jain · Mumbai · no gluten" },
  { diet: "eggetarian", badge: "border-[var(--turmeric)]/50 bg-[var(--turmeric-soft)] text-[var(--turmeric-text)]", email: "demo.egg@twiggy.local", label: "Eggetarian · Delhi · no shellfish" },
  { diet: "nonveg", badge: "border-[var(--chilli)]/50 bg-[var(--chilli-soft)] text-[var(--chilli-text)]", email: "demo.nonveg@twiggy.local", label: "Non-Veg · Hyderabad · no dairy" },
];

export default function LoginPage() {
  const router = useRouter();
  const { setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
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
    <AuthBackdrop>
      <div className="mx-auto w-full max-w-md">
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)]/82 p-6 shadow-[var(--shadow-ticket)] backdrop-blur-xl">
        <h1 className="font-display text-2xl font-bold text-[var(--text)]">Log in to Twiggy Genie</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          New here?{" "}
          <Link href="/signup" className="font-semibold text-[var(--plum-text)] hover:underline">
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
              className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-3 py-2.5 text-sm text-[var(--text)]"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-medium text-[var(--text-muted)]">
              Password
            </label>
            <div className="relative mt-1">
              <input
                id="password"
                name="password"
                type={showPw ? "text" : "password"}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] py-2.5 pr-10 pl-3 text-sm text-[var(--text)]"
              />
              <button
                type="button"
                aria-label={showPw ? "Hide password" : "Show password"}
                onClick={() => setShowPw((v) => !v)}
                className="absolute inset-y-0 right-2 flex items-center text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <IconEye className="h-4 w-4" />
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-[var(--chilli)]/40 bg-[var(--chilli-soft)] p-2.5 text-xs font-medium text-[var(--chilli-text)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-plum w-full rounded-xl py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Log in"}
          </button>
        </form>

        <div className="mt-6 border-t border-[var(--border)] pt-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            Try a seeded demo account (dummy data):
          </p>
          <div className="mt-2.5 grid grid-cols-1 gap-2">
            {DEMO_USERS.map((d) => (
              <button
                key={d.email}
                type="button"
                disabled={busy}
                onClick={() => void submitLogin(d.email, "TwiggyDemo123!")}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)]/80 px-3 py-2 text-left text-xs transition hover:border-[var(--plum-text)]"
              >
                <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${d.badge}`}>
                  {formatDiet(d.diet)}
                </span>
                <span className="text-[var(--text)]">{d.label}</span>
              </button>
            ))}
          </div>
        </div>
        </div>
      </div>
    </AuthBackdrop>
  );
}
