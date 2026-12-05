"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/", label: "Card" },
  { href: "/wallet", label: "Wallet" },
];

/** The two tools: check a card, or read a wallet's history. */
export function HeaderNav() {
  const path = usePathname();
  return (
    <nav aria-label="Tools" className="flex items-center gap-0.5 rounded-full border border-line bg-card p-0.5 shadow-[0_1px_2px_rgba(15,17,16,0.03)]">
      {TABS.map((t) => {
        const active = t.href === "/" ? path === "/" : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${active ? "bg-ink text-white" : "text-ink-2 hover:bg-hover hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
