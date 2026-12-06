import Link from "next/link";

import { HeaderNav } from "./HeaderNav";

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg width="32" height="32" viewBox="0 0 40 40" fill="none" aria-hidden="true" className="shrink-0">
        <circle cx="17" cy="17" r="11" stroke="#1c1c29" strokeWidth="3.2" />
        <path d="M25 25l8 8" stroke="#1c1c29" strokeWidth="3.6" strokeLinecap="round" />
        <path d="M17 9.5v15" stroke="#1c1c29" strokeWidth="1.6" strokeLinecap="round" />
        <rect x="14" y="13.5" width="6" height="7" rx="1.4" fill="#a7e478" stroke="#1c1c29" strokeWidth="1.4" />
      </svg>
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
