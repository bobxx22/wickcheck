import { ExternalLink } from "lucide-react";

export function Footer() {
  return (
    <footer className="border-t border-line bg-canvas">
      <div className="mx-auto flex max-w-[1160px] flex-col items-center justify-between gap-3 px-3.5 py-5 text-[12px] text-muted sm:flex-row sm:px-5">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 sm:justify-start">
          <span className="font-semibold text-ink">wickcheck</span>
          <span aria-hidden="true">·</span>
          <span>Not financial or trading advice.</span>
          <span aria-hidden="true">·</span>
          <span>A screenshot goes once to a reading service and is never stored.</span>
        </div>
        <a
          href="https://www.coingecko.com"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-ink"
        >
          Powered by CoinGecko
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </footer>
  );
}
