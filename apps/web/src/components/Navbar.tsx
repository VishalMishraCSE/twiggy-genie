"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { formatAllergen, formatDiet } from "@/lib/format";
import { useAuth } from "./AuthProvider";
import {
  IconBag,
  IconCompass,
  IconLogOut,
  IconPin,
  IconSparkles,
  IconUser,
  IconUsers,
  IconUtensils,
} from "./Icons";
import { ThemeToggle } from "./ThemeToggle";

const NAV_LINKS = [
  { href: "/", label: "Genie", Icon: IconSparkles },
  { href: "/browse", label: "Browse", Icon: IconUtensils },
  { href: "/solver", label: "Solver", Icon: IconCompass },
  { href: "/group", label: "Group", Icon: IconUsers },
  { href: "/orders", label: "Orders", Icon: IconBag },
  { href: "/profile", label: "Profile", Icon: IconUser },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-30 w-full border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 w-full max-w-[1680px] items-center justify-between gap-3 px-3 sm:px-5 lg:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 font-display text-xl font-bold tracking-tight text-[var(--text)]"
          >
            <span className="btn-plum flex h-9 w-9 items-center justify-center rounded-xl text-base font-bold text-white">
              T
            </span>
            <span className="leading-none">
              Twiggy <span className="text-[var(--plum-text)]">Genie</span>
            </span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-1 lg:flex">
            {NAV_LINKS.map(({ href, label, Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                    active
                      ? "border border-[#934aa6]/60 bg-gradient-to-b from-[#492259]/90 to-[#2b1436]/90 text-white shadow-[0_0_20px_-6px_rgba(168,85,247,0.7)]"
                      : "border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]/70 hover:text-[var(--text)]"
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? "text-[#e9c8ff]" : "opacity-80"}`} />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <ThemeToggle />
          {user ? (
            <>
              <div className="hidden shrink-0 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)]/80 px-3 py-1 xl:flex whitespace-nowrap">
                <IconPin className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <div className="flex flex-col leading-tight">
                  <span className="text-[11px] font-medium text-[var(--text)]">
                    {user.city} ·{" "}
                    <span className="font-semibold text-[var(--leaf-text)]">
                      {formatDiet(user.diet)}
                    </span>
                  </span>
                  {user.allergens.length > 0 && (
                    <span className="text-[10px] text-[var(--text-muted)]">
                      No {user.allergens.map(formatAllergen).join(", ")}
                    </span>
                  )}
                </div>
              </div>
              <div className="hidden shrink-0 items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)]/80 py-1 pr-3 pl-1 sm:flex whitespace-nowrap">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--plum)] text-xs font-bold text-white">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[130px] truncate text-xs font-semibold text-[var(--text)]">
                  {user.name}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.push("/login");
                }}
                aria-label="Log out"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/80 px-3 text-xs font-medium text-[var(--text)] transition hover:border-[var(--chilli)] hover:text-[var(--chilli-text)]"
              >
                <IconLogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Log out</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="btn-plum rounded-full px-4 py-1.5 text-sm font-semibold text-white transition"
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
        className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border)] bg-[var(--surface)]/95 px-3 py-2 lg:hidden"
      >
        {NAV_LINKS.map(({ href, label, Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium ${
                active
                  ? "btn-plum text-white"
                  : "border border-transparent bg-[var(--surface-elevated)]/60 text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
