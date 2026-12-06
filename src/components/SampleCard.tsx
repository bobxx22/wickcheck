import type { Example } from "@/lib/examples";

/** A drawn card for a built-in example, marked as a sample. */
export function SampleCard({ example }: { example: Example }) {
  const f = example.fields;
  const long = f.side === "long";
  const loss = f.pnlPercent?.trim().startsWith("-");
  return (
    <div className="relative overflow-hidden rounded-[20px] border border-[#272a28] bg-[#111312] p-4 text-white">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#a1a7a3]">Perpetual</span>
        <span className="rounded border border-[#d97706]/30 bg-[#8f5100]/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] text-[#d97706]">
          Sample
        </span>
      </div>
      <div className="mb-1 flex items-center gap-2">
        <span className="text-[16px] font-semibold tracking-[-0.02em]">{f.symbol}</span>
        <span className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase ${long ? "bg-[#0e7a43]/20 text-[#34d399]" : "bg-[#b42318]/20 text-[#f87171]"}`}>
          {f.side} {f.leverage}
        </span>
        {f.marginMode && <span className="font-mono text-[10px] uppercase text-[#a1a7a3]">{f.marginMode}</span>}
      </div>
      <div className={`my-2.5 font-mono text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] tabular-nums ${loss ? "text-[#f87171]" : "text-[#34d399]"}`}>
        {f.pnlPercent}
      </div>
      <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-2 font-mono text-[11.5px] tabular-nums">
        <div>
          <div className="text-[10px] uppercase text-[#a1a7a3]">Entry price</div>
          <div className="mt-0.5 font-medium">{f.entryPrice}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-[#a1a7a3]">{f.exitPriceLabel === "last" ? "Last price" : "Mark price"}</div>
          <div className="mt-0.5 font-medium">{f.exitPrice}</div>
        </div>
      </div>
      <p className="mt-2.5 text-[11px] leading-[1.35] text-[#a1a7a3]">Made up for this site from real market prices. {example.shows}</p>
    </div>
  );
}
