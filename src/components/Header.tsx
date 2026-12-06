import Link from "next/link";

import { HeaderNav } from "./HeaderNav";

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-white" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M5 2.25V13.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <rect x="3.3" y="5" width="3.4" height="5.5" rx="0.9" fill="currentColor" />
          <path d="M8.5 8.8L10.4 10.7L13.6 5.6" stroke="#a7e478" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="text-[17px] font-medium tracking-[-0.03em] text-ink">wickcheck</span>
    </span>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-30 bg-canvas/75 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] max-w-[1160px] items-center justify-between gap-3 px-3.5 sm:h-[76px] sm:px-6">
        <Link href="/" aria-label="Wickcheck home">
          <Logo />
        </Link>
        <HeaderNav />
        <div className="hidden items-center gap-2 rounded-full bg-white/75 px-4 py-2.5 text-[13px] text-ink-2 shadow-[var(--shadow-chip)] md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-lime-deep" aria-hidden="true" />
          No login. Screenshots are not stored.
        </div>
      </div>
    </header>
  );
}
