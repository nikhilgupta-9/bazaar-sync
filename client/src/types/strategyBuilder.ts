// Types for the Strategy Builder leg model + calculation results.
//
// This mirrors the shape already implemented in client/src/utils/payoff.js
// and client/src/utils/blackScholes.js (JS, computed client-side — this repo
// has never sent legs to a server to be priced; the server only supplies the
// raw option chain each leg is built from, via GET /api/option-chain/:symbol).
// These interfaces are a TS-typed restatement of that existing contract, not
// a new one — StrategyBuilder.jsx/Simulator.jsx would need to be ported to
// .tsx to actually consume them, which hasn't happened in this pass.

export type OptionRight = "CE" | "PE";
export type LegAction = "buy" | "sell";

/** One leg in the strategy builder, as StrategyBuilder.jsx/Simulator.jsx construct it. */
export interface StrategyLeg {
  action: LegAction;
  type: OptionRight;
  strike: number;
  /** Entry LTP at the moment the leg was added, from the option chain row. */
  premium: number;
  /** Lot count (the "Lots" stepper in the UI) — NOT share count. */
  qty: number;
  /** Real per-lot share count for this symbol at leg-build time (see Gotcha: never hardcode 50/75). */
  lotSize: number;
  /** 'YYYY-MM-DD'. Optional — absent only for legacy legs built before multi-expiry support. */
  expiry?: string;
  /** Entry IV in percent (e.g. 14.5), used to reprice later-dated legs and for POP/expected-move. */
  iv?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
}

/** One sampled point of the expiry (and optionally mark-to-market) payoff curve. */
export interface PayoffCurvePoint {
  price: number;
  pnl: number;
  /** Present only after addMarkToMarketCurve() runs. */
  todayPnl?: number;
}

export type MaxProfitLoss = number | "Unlimited";

export interface NetGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

export interface MarginDetails {
  estMargin: number | null;
  fundsRequired: number | null;
  netPremium: number;
  premiumPaid: number;
  premiumReceived: number;
  isHedged: boolean;
}

/** The full set of derived figures the Strategy Builder page renders per leg set. */
export interface StrategyCalculationResult {
  curve: PayoffCurvePoint[];
  breakevens: number[];
  maxProfit: MaxProfitLoss | null;
  maxLoss: MaxProfitLoss | null;
  /** "NA" when maxLoss is Unlimited (no defined risk to compare against). */
  riskRewardRatio: number | "NA" | "—";
  netGreeks: NetGreeks;
  margin: MarginDetails;
  /** Probability of Profit, 0-1 — approximation, see payoff.js header. Null if spot/IV unavailable. */
  pop: number | null;
  /** ±1SD/±2SD expected-move band around spot, for the chart's reference lines. */
  expectedMove: { oneSd: [number, number]; twoSd: [number, number] } | null;
}

/** One row of GET /api/option-chain/:symbol — a single strike's CE+PE pair. */
export interface OptionChainRow {
  strike: number;
  ce: OptionChainSide | null;
  pe: OptionChainSide | null;
}

export interface OptionChainSide {
  ltp: number;
  oi: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  /** Last-tick timestamp (ms) — used by useOptionChain's staleness check. */
  ts?: number;
}

export interface OptionChainResponse {
  symbol: string;
  spot: number;
  vix: number | null;
  futurePrice: number | null;
  futureExpiry: string | null;
  lotSize: number;
  /** Every expiry from the instrument master; only the nearest is truly live (see CLAUDE.md Gotcha #9). */
  expiries: string[];
  expiry: string;
  atmStrike: number;
  maxPainStrike: number;
  pcr: number;
  rows: OptionChainRow[];
}
