"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { formatAllergen, formatDiet } from "@/lib/format";
import { useAuth } from "./AuthProvider";
import { ThemeToggle } from "./ThemeToggle";

const NAV_LINKS = [
  { href: "/", label: "Genie" },
  { href: "/browse", label: "Browse" },
  { href: "/solver", label: "Solver" },
  { href: "/group", label: "Group" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Profile" },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-5">
          <Link
            href="/"
            className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[var(--text)]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--plum)] text-sm font-bold text-white">
              T
            </span>
            <span>
              Twiggy <span className="text-[var(--plum-text)]">Genie</span>
            </span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => {
              const active =
                link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-[var(--plum-soft)] text-[var(--plum-text)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          {user ? (
            <>
              <div className="hidden flex-col items-end sm:flex">
                <span className="text-xs font-semibold text-[var(--text)]">{user.name}</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {user.city} ·{" "}
                  <span className="font-semibold text-[var(--leaf-text)]">
                    {formatDiet(user.diet)}
                  </span>
                  {user.allergens.length > 0
                    ? ` · No ${user.allergens.map(formatAllergen).join(", ")}`
                    : ""}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.push("/login");
                }}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition hover:border-[var(--plum-text)]"
              >
                Log out
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-[var(--plum)] px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-[var(--plum-hover)]"
              >
                Sign up
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        aria-label="Mobile navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 md:hidden"
      >
        {NAV_LINKS.map((link) => {
          const active =
            link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? "page" : undefined}
              className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                active
                  ? "bg-[var(--plum)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {link.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
