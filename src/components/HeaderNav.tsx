"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/", label: "Card" },
  { href: "/wallet", label: "Wallet" },
];

/** The two tools in a white capsule: check a card, or read a wallet's history. */
export function HeaderNav() {
  const path = usePathname();
  return (
    <nav aria-label="Tools" className="flex items-center gap-1 rounded-full bg-white p-1 shadow-[var(--shadow-glass)] sm:p-1.5">
      {TABS.map((t) => {
        const active = t.href === "/" ? path === "/" : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-full px-3.5 py-2 text-[13.5px] transition-colors sm:px-4 sm:py-2.5 sm:text-[14px] ${active ? "bg-ink/[0.075] text-ink" : "text-ink-2 hover:bg-ink/[0.04] hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
