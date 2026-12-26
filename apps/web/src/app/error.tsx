"use client";

import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <h2 className="text-xl font-semibold text-white">Something went wrong</h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        {error.message || "We hit an unexpected error loading this view."}
      </p>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        No order was placed automatically. Check your cart or orders before retrying.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Try again
        </button>
        <Link
          href="/browse"
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm text-white hover:border-[var(--accent)]"
        >
          Browse manually
        </Link>
        <Link
          href="/orders"
          className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm text-white hover:border-[var(--accent)]"
        >
          View orders
        </Link>
      </div>
    </div>
  );
}
