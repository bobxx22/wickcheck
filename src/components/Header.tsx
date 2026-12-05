import Link from "next/link";

import { HeaderNav } from "./HeaderNav";

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-ink text-white" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M5 2.25V13.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <rect x="3.3" y="5" width="3.4" height="5.5" rx="0.9" fill="currentColor" />
          <path d="M8.5 8.8L10.4 10.7L13.6 5.6" stroke="#34d399" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="text-[16.5px] font-semibold tracking-[-0.025em] text-ink">wickcheck</span>
    </span>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-30 h-[60px] border-b border-line bg-canvas/90 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1160px] items-center justify-between gap-3 px-3.5 sm:px-5">
        <div className="flex items-center gap-3 sm:gap-5">
          <Link href="/" aria-label="Wickcheck home">
            <Logo />
          </Link>
          <HeaderNav />
        </div>
        <div className="flex items-center gap-2 font-mono text-[11.5px] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-good" aria-hidden="true" />
          <span className="hidden sm:inline md:hidden">No login</span>
          <span className="hidden md:inline">No login. Screenshots are not stored.</span>
        </div>
      </div>
    </header>
  );
}
