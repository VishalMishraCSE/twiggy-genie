"use client";

import type { ReactNode } from "react";

/**
 * Full-bleed editorial Indian feast backdrop framed around the left & right edges
 * with a soft espresso/cream vignette behind centered frosted-glass auth cards.
 */
export function AuthBackdrop({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-[calc(100dvh-5rem)] w-full items-center justify-center py-6">
      {/* Full-viewport fixed photo layer (below sticky navbar) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 top-14 z-0 overflow-hidden">
        <img
          src="/images/auth-food-bg.jpg"
          alt=""
          className="h-full w-full object-cover object-center opacity-85"
        />
        {/* Warm vignette & center readability scrim (adapts cleanly to dark & light modes) */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 52% 68% at 50% 50%, color-mix(in srgb, var(--bg) 82%, transparent) 0%, color-mix(in srgb, var(--bg) 42%, transparent) 62%, color-mix(in srgb, var(--bg) 58%, transparent) 100%)",
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, color-mix(in srgb, var(--bg) 55%, transparent) 0%, transparent 25%, transparent 78%, color-mix(in srgb, var(--bg) 68%, transparent) 100%)",
          }}
        />
      </div>

      <div className="relative z-10 w-full">{children}</div>
    </div>
  );
}
