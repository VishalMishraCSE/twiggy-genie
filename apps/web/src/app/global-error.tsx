"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ background: "#0b0f17", color: "#fff", fontFamily: "system-ui, sans-serif", padding: "4rem 1rem", textAlign: "center" }}>
        <h1 style={{ fontSize: "1.5rem", fontWeight: 600 }}>Twiggy Genie hit an unexpected error</h1>
        <p style={{ marginTop: "0.75rem", color: "#9ca3af", fontSize: "0.9rem" }}>
          {error.message || "Please reload the page."} No order was placed automatically.
        </p>
        <button
          type="button"
          onClick={() => reset()}
          style={{ marginTop: "1.5rem", padding: "0.6rem 1.2rem", borderRadius: "0.5rem", background: "#f97316", color: "#fff", border: "none", cursor: "pointer" }}
        >
          Reload app
        </button>
      </body>
    </html>
  );
}
