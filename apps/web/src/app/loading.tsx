export default function Loading() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 py-12" role="status" aria-live="polite">
      <div className="h-7 w-48 animate-pulse rounded bg-[var(--surface-elevated)]" />
      <div className="h-28 w-full animate-pulse rounded-xl bg-[var(--surface-elevated)]" />
      <div className="h-28 w-full animate-pulse rounded-xl bg-[var(--surface-elevated)]" />
      <span className="sr-only">Loading Twiggy Genie…</span>
    </div>
  );
}
