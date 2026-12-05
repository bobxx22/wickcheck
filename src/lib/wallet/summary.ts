import type { WalletPosition } from "./phoenix";

/** What the positions that were read add up to. Results count fees and funding. */
export interface WalletSummary {
  closed: number;
  open: number;
  /** Closed with a net gain or a net loss after fees and funding. */
  wins: number;
  losses: number;
  /** wins / closed; null with no closed position. */
  winShare: number | null;
  /** Over the closed positions, USD. */
  net: number;
  realized: number;
  fees: number;
  funding: number;
  worst: WalletPosition | null;
  best: WalletPosition | null;
  /** Ended by a liquidation or an auto-deleverage. */
  liquidated: number;
  /** The first opening and the last closing among the positions read. */
  first: number | null;
  last: number | null;
}

export function summarize(positions: WalletPosition[]): WalletSummary {
  const closed = positions.filter((p) => p.status === "closed");
  const sum = (f: (p: WalletPosition) => number) => closed.reduce((s, p) => s + f(p), 0);
  const wins = closed.filter((p) => p.netPnl > 0).length;
  const byNet = [...closed].sort((a, b) => a.netPnl - b.netPnl);
  const closings = closed.map((p) => p.closedAt).filter((t): t is number => t != null);
  return {
    closed: closed.length,
    open: positions.length - closed.length,
    wins,
    losses: closed.filter((p) => p.netPnl < 0).length,
    winShare: closed.length ? wins / closed.length : null,
    net: sum((p) => p.netPnl),
    realized: sum((p) => p.realizedPnl),
    fees: sum((p) => p.fees),
    funding: sum((p) => p.funding),
    worst: byNet[0] && byNet[0].netPnl < 0 ? byNet[0] : null,
    best: byNet.length && byNet[byNet.length - 1]!.netPnl > 0 ? byNet[byNet.length - 1]! : null,
    liquidated: closed.filter((p) => p.closeReason === "liquidated" || p.closeReason === "adl").length,
    first: positions.length ? Math.min(...positions.map((p) => p.openedAt)) : null,
    last: closings.length ? Math.max(...closings) : null,
  };
}
