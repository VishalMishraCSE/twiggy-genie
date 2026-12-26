"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "./AuthProvider";

const NAV_LINKS = [
  { href: "/", label: "Genie Chat" },
  { href: "/browse", label: "Browse" },
  { href: "/solver", label: "Meal Solver" },
  { href: "/group", label: "Group Order" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Profile & MCP" },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[#0f1115]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-lg font-bold tracking-tight text-white"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-sm font-black text-white shadow-lg shadow-orange-500/20">
              T
            </span>
            <span>
              Twiggy <span className="text-[var(--accent)]">Genie</span>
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
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-[var(--surface-elevated)] text-white"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-white"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <>
              <div className="hidden flex-col items-end sm:flex">
                <span className="text-xs font-medium text-white">{user.name}</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {user.city} ·{" "}
                  <span className="uppercase text-[var(--safe)]">{user.diet}</span>
                  {user.allergens.length > 0 ? ` · no ${user.allergens.join(", ")}` : ""}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.push("/login");
                }}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition hover:border-neutral-500 hover:text-white"
              >
                Log out
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-white"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)]"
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
        className="flex items-center justify-around border-t border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 md:hidden"
      >
        {NAV_LINKS.map((link) => {
          const active =
            link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                active ? "bg-[var(--accent)] text-white" : "text-[var(--text-muted)]"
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
