"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { ApiClientError, apiFetch } from "@/lib/api";

export default function GroupLauncherPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [title, setTitle] = useState("Friday Team Lunch");
  const [minutes, setMinutes] = useState("120");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const createGroup = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ shareToken: string }>("/api/groups", {
        method: "POST",
        body: JSON.stringify({
          title,
          expiresInMinutes: Number(minutes) || 120,
        }),
      });
      router.push(`/group/view?token=${res.shareToken}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading…</div>;
  if (!user) {
    return (
      <div className="py-16 text-center text-sm text-[var(--text-muted)]">
        Please <Link href="/login" className="text-[var(--accent)] underline">log in</Link> to host a Safe Group Order.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-10">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h1 className="text-xl font-bold text-[var(--text)]">Start a Safe Group Order</h1>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Guests join via an expiring share link (no account needed). Every item is checked against{" "}
          <strong>the person it is for</strong>, split exactly to the paisa including fees, and guest
          diet/allergen data is deleted when the link expires.
        </p>

        <div className="mt-5 space-y-4">
          <div>
            <label htmlFor="g-title" className="block text-xs text-[var(--text-muted)]">Group name</label>
            <input
              id="g-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
          <div>
            <label htmlFor="g-ttl" className="block text-xs text-[var(--text-muted)]">Link expires in (minutes)</label>
            <input
              id="g-ttl"
              type="number"
              min={5}
              max={240}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>
          {error && <p role="alert" className="text-xs text-[var(--chilli-text)]">{error}</p>}
          <button
            type="button"
            disabled={busy}
            onClick={() => void createGroup()}
            className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? "Creating link…" : "Create Expiring Share Link"}
          </button>
        </div>
      </div>
    </div>
  );
}
