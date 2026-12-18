// Sample fetch + calculation flow for /strategy-builder, typed against
// strategyBuilder.ts. This is a reference only (the real page is
// StrategyBuilder.jsx, plain JS) — it shows how the existing REST call and
// the existing payoff.js functions compose, with the types above attached.
//
// Nothing here calls a "calculate strategy" endpoint, because this codebase
// has never had one: the server only ever returns the raw option chain
// (GET /api/option-chain/:symbol); every payoff/Greek/breakeven figure is
// computed in the browser from that chain, via payoff.js. That matches what
// the session.har capture showed for StockMojo too — their server endpoint
// (`data.stockmojo.in/live/simulator/oca`) takes no leg data, so they must
// be doing the same client-side computation, just with a different data feed.

import type {
  OptionChainResponse,
  StrategyLeg,
  StrategyCalculationResult,
} from "./strategyBuilder";

import {
  computePayoffCurve,
  computeBreakevens,
  computeMaxProfitLoss,
  computeRiskRewardRatio,
  computeNetGreeks,
  computeMarginDetails,
  computePOP,
  computeExpectedMove,
  addMarkToMarketCurve,
} from "../utils/payoff.js";
import { yearsToExpiry } from "../utils/blackScholes.js";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5001";

/** Fetches the live/historical option chain a leg is built from. Mirrors services/optionChainApi.js. */
export async function fetchOptionChain(
  symbol: string,
  expiry?: string,
): Promise<OptionChainResponse> {
  const url = new URL(`${API_BASE}/api/option-chain/${symbol.toLowerCase()}`);
  if (expiry) url.searchParams.set("expiry", expiry);

  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`Option chain request failed: ${res.status}`);
  }
  return (await res.json()) as OptionChainResponse;
}

/**
 * Computes every figure the Strategy Builder's stats sidebar/chart needs for
 * a given leg set + current spot — entirely client-side, no server round trip.
 */
export function calculateStrategy(
  legs: StrategyLeg[],
  spot: number,
  atmIvPercent: number | null,
): StrategyCalculationResult {
  if (!legs.length) {
    return {
      curve: [],
      breakevens: [],
      maxProfit: null,
      maxLoss: null,
      riskRewardRatio: "—",
      netGreeks: { delta: 0, gamma: 0, theta: 0, vega: 0 },
      margin: {
        estMargin: null,
        fundsRequired: null,
        netPremium: 0,
        premiumPaid: 0,
        premiumReceived: 0,
        isHedged: false,
      },
      pop: null,
      expectedMove: null,
    };
  }

  const strikes = legs.map((l) => l.strike);
  const minPrice = Math.min(...strikes) * 0.7;
  const maxPrice = Math.max(...strikes) * 1.3;

  let curve = computePayoffCurve(legs, { minPrice, maxPrice, steps: 120 });

  const earliestExpiry = legs
    .map((l) => l.expiry)
    .filter(Boolean)
    .sort()[0];
  const yearsRemaining = earliestExpiry ? yearsToExpiry(earliestExpiry) : 0;
  curve = addMarkToMarketCurve(curve, legs, yearsRemaining, Date.now());

  const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);

  return {
    curve,
    breakevens: computeBreakevens(curve),
    maxProfit,
    maxLoss,
    riskRewardRatio: computeRiskRewardRatio(maxProfit, maxLoss),
    netGreeks: computeNetGreeks(legs),
    margin: computeMarginDetails(legs, spot, legs[0]?.type ? "NIFTY" : "NIFTY"),
    pop: atmIvPercent != null ? computePOP(curve, spot, atmIvPercent, yearsRemaining) : null,
    expectedMove:
      atmIvPercent != null ? computeExpectedMove(spot, atmIvPercent, yearsRemaining) : null,
  };
}

/** Example composition: load the chain, build legs, calculate — as a page would call it on mount/leg-change. */
export async function loadAndCalculate(
  symbol: string,
  legs: StrategyLeg[],
): Promise<{ chain: OptionChainResponse; result: StrategyCalculationResult }> {
  const chain = await fetchOptionChain(symbol);
  const atmRow = chain.rows.find((r) => r.strike === chain.atmStrike);
  const atmIv = atmRow?.ce?.iv ?? atmRow?.pe?.iv ?? null;

  const result = calculateStrategy(legs, chain.spot, atmIv);
  return { chain, result };
}
