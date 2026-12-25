import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  fetchSimulatorDates,
  fetchSimulatorChain,
  fetchSimulatorFutures,
  fetchNseHolidays,
  runSimulatorReplay,
} from "../services/simulatorApi";
import { fetchSymbolList } from "../services/optionChainApi";
import SavedStrategiesModal from "../components/SavedStrategiesModal";
import ConfirmDialog from "../components/ConfirmDialog";
import ContractChartModal from "../components/ContractChartModal";
import ThemeSelect from "../components/ThemeSelect";
import { SymbolLogo, getSymbolMeta, MCX_SYMBOLS } from "../utils/symbolIcons";
import { formatPrice } from "../utils/format";
import {
  computePayoffCurve,
  computeBreakevens,
  computeMaxProfitLoss,
  computeRiskRewardRatio,
  computeNetGreeks,
  addMarkToMarketCurve,
  computeExpectedMove,
  computePOP,
  computeEstMargin,
  computeMarginDetails,
  evaluationExpiryOf,
  legMultiplier,
  otherAction,
} from "../utils/payoff";
import { yearsToExpiry, daysUntilExpiry, bsPrice } from "../utils/blackScholes";
import OiBar from "../components/OiBar";
import StaleBadge from "../components/strategy/StaleBadge";
import PriceSlTgModal from "../components/strategy/PriceSlTgModal";
import { SLTG_MODES } from "../components/strategy/sltgModes";
import TradeAlertToasts from "../components/strategy/TradeAlertToasts";
import SquareOffAlertBanner from "../components/strategy/SquareOffAlertBanner";
import PortfolioGreeksTable from "../components/strategy/PortfolioGreeksTable";
import PayoffChart from "../components/PayoffChart";
import PresetStrategies from "../components/PresetStrategies";
import CandlestickChart from "../components/CandlestickChart";
import StrategyChart from "../components/StrategyChart";
import StrategyTradingViewChart from "../components/StrategyTradingViewChart";
import { SlCalender } from "react-icons/sl";
import { FiPower, FiSettings, FiTrash2, FiRefreshCw, FiArchive, FiChevronLeft, FiChevronRight, FiChevronsLeft, FiChevronsRight, FiRotateCcw, FiTarget, FiEye, FiFolder, FiZap, FiChevronDown, FiBarChart2, FiTrendingUp, FiDroplet, FiBriefcase, FiLink, FiList, FiClock, FiLayout } from "react-icons/fi";
import { useSpanMargin } from "../hooks/useSpanMargin";

const DEFAULT_INDEX_LOT_SIZES = {
  NIFTY: 50,
  BANKNIFTY: 15,
  FINNIFTY: 25,
  MIDCPNIFTY: 50,
  SENSEX: 10,
  BANKEX: 15,
};

const SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Wall-clock playback speed, split into two independent controls like the
// stockmojo reference: "Move" (how many stored per-minute samples advance
// per tick) and "Every" (real-world interval between ticks). "1 day" isn't
// offered as a Move step — the replay series is scoped to ONE historical
// day (see simulatorController.js's replay endpoint), so there's nowhere
// for a day-sized step to land; offering it would either silently do
// nothing or require reinterpreting it as something else, neither of which
// is honest about what Autoplay actually does here.
const MOVE_OPTIONS = [
  { key: "1m", label: "1 min", stepPerTick: 1 },
  { key: "5m", label: "5 min", stepPerTick: 5 },
  { key: "15m", label: "15 min", stepPerTick: 15 },
  { key: "1h", label: "1 hr", stepPerTick: 60 },
];
const EVERY_OPTIONS = [
  { key: "1s", label: "1 sec", tickMs: 1000 },
  { key: "3s", label: "3 sec", tickMs: 3000 },
  { key: "5s", label: "5 sec", tickMs: 5000 },
];

const CHART_TABS = [
  ["payoff", "Payoff"],
  ["strategy", "Strategy Chart"],
  ["nifty", "NIFTY Chart"],
  ["combined", "Strategy Chart + NIFTY Chart"],
];

function formatRiskReward(profit, loss, rewardRiskMode) {
  if (profit == null || loss == null) return "—";
  if (loss === "Unlimited" || profit === "Unlimited") return "N/A";
  if (typeof profit !== "number" || typeof loss !== "number") return "—";
  const p = Math.abs(profit);
  const l = Math.abs(loss);
  if (l < 0.01) return "N/A";
  if (p < 0.01) return "N/A";
  if (rewardRiskMode) {
    return `${(p / l).toFixed(2)} : 1`;
  }
  return `1 : ${(l / p).toFixed(2)}`;
}

let legIdCounter = 0;

const DEFAULT_FAVORITES = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const FAVORITES_KEY = "bazaarSync.simulator.favoriteSymbols";

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_FAVORITES;
  } catch {
    return DEFAULT_FAVORITES;
  }
}

function ActionTooltip({ label, children, side = "top" }) {
  if (!label) return children;
  return (
    <div className="relative group inline-flex items-center justify-center">
      {children}
      <div
        className={`pointer-events-none absolute ${
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"
        } left-1/2 -translate-x-1/2 z-50 hidden group-hover:flex flex-col items-center whitespace-nowrap transition-all duration-150`}
      >
        <div className="rounded bg-neutral-900/95 dark:bg-black px-2 py-0.5 text-[0.625rem] sm:text-[0.6875rem] font-semibold text-white shadow-xl ring-1 ring-white/10 tracking-wide">
          {label}
        </div>
        <div
          className={`w-0 h-0 border-x-4 border-x-transparent ${
            side === "top" ? "border-t-4 border-t-neutral-900/95 dark:border-t-black" : "border-b-4 border-b-neutral-900/95 dark:border-b-black"
          }`}
        />
      </div>
    </div>
  );
}

// Positions the user has placed (buy/sell legs) survive expiry/time/DATE
// navigation within Simulator AND leaving the page entirely (switching to
// another route, or reloading) — persisted per symbol so switching symbols
// still starts fresh for that symbol, matching favoriteSymbols' localStorage
// convention above. A position stays OPEN as you move between dates (same
// model Strategy Builder uses for symbol/expiry navigation — reprice
// against whatever's loaded, never auto-clear); see selectDate's 2026-09-13
// comment for why this replaced an earlier "archive + clear on date change"
// design. "Reset Workspace" (explicit) discards outright; "Archive" (also
// explicit, see archiveCurrentPosition) snapshots into Upcoming Positions
// and clears — nothing happens to `legs` on navigation by itself anymore.
const SIM_LEGS_KEY_PREFIX = "bazaarSync.simulator.legs.";

function loadSavedLegs(sym) {
  try {
    const raw = localStorage.getItem(SIM_LEGS_KEY_PREFIX + sym);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    // Keep legIdCounter past any restored id so newly-added legs never
    // collide with a restored one.
    const maxId = parsed.reduce((m, l) => Math.max(m, l.id || 0), 0);
    if (maxId >= legIdCounter) legIdCounter = maxId + 1;
    return parsed;
  } catch {
    return [];
  }
}

function saveLegs(sym, legsToSave) {
  try {
    if (legsToSave.length) {
      localStorage.setItem(SIM_LEGS_KEY_PREFIX + sym, JSON.stringify(legsToSave));
    } else {
      localStorage.removeItem(SIM_LEGS_KEY_PREFIX + sym);
    }
  } catch {
    // localStorage unavailable — positions just won't survive navigation this session
  }
}

// "Upcoming Positions" — a read-only journal of legs the user explicitly
// archived (via archiveCurrentPosition, the "Archive" button) rather than a
// live position. Was previously populated automatically on every date
// change (see selectDate's 2026-09-13 comment for why that changed — a
// position now stays open across date navigation instead). Each entry is a
// snapshot, not a live position: nothing here is re-priced or editable,
// it's just a record of "this is what was built, for this date" — same
// "gap, not a guess" honesty convention the rest of this app uses, rather
// than pretending a snapshot from one day is still tradeable state on
// another. Persisted per symbol, same pattern as legs above.
const SIM_UPCOMING_KEY_PREFIX = "bazaarSync.simulator.upcoming.";
let upcomingIdCounter = 0;

function loadUpcomingPositions(sym) {
  try {
    const raw = localStorage.getItem(SIM_UPCOMING_KEY_PREFIX + sym);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    const maxId = parsed.reduce((m, e) => Math.max(m, e.id || 0), 0);
    if (maxId >= upcomingIdCounter) upcomingIdCounter = maxId + 1;
    return parsed;
  } catch {
    return [];
  }
}

function saveUpcomingPositions(sym, entries) {
  try {
    if (entries.length) {
      localStorage.setItem(SIM_UPCOMING_KEY_PREFIX + sym, JSON.stringify(entries));
    } else {
      localStorage.removeItem(SIM_UPCOMING_KEY_PREFIX + sym);
    }
  } catch {
    // localStorage unavailable — the journal just won't survive navigation this session
  }
}

// Same searchable-dropdown row as Strategy Builder's symbol picker (star
// toggles favorites, which the pill's chevrons cycle through) — kept as its
// own local copy rather than a shared import since each page owns its own
// symbol-picker state independently (see StrategyBuilder.jsx for the sibling).
function SymbolOption({ sym, active, isFav, onPick, onToggleFav, disabled = false }) {
  const meta = getSymbolMeta(sym);
  return (
    <div
      onClick={() => !disabled && onPick(sym)}
      title={disabled ? "No live/historical data yet — coming soon" : undefined}
      className={`flex items-center justify-between px-3 py-2 transition rounded-[5px] mx-1 my-0.5 ${
        disabled
          ? "opacity-50 cursor-not-allowed"
          : active
          ? "bg-emerald-50/80 text-emerald-900 font-bold dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
          : "hover:bg-gray-50 text-gray-800 dark:text-gray-200 dark:hover:bg-gray-800/60 cursor-pointer"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <SymbolLogo symbol={sym} size="sm" />
        <div className="truncate">
          <div className="text-xs font-bold leading-tight">{sym}</div>
          <div className="text-micro text-gray-400 truncate max-w-[140px]">{meta.name || sym}</div>
        </div>
      </div>
      {disabled ? (
        <span className="px-1.5 py-0.5 text-[0.5625rem] font-bold uppercase text-gray-400 border border-gray-300 dark:border-white/10 rounded shrink-0">
          Soon
        </span>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFav(sym);
          }}
          className={`px-1.5 py-0.5 text-xs transition ${
            isFav ? "text-amber-500 hover:text-amber-600 scale-110" : "text-gray-300 hover:text-gray-400 dark:text-gray-600"
          }`}
          title={isFav ? "Remove from favorites" : "Add to favorites"}
        >
          ★
        </button>
      )}
    </div>
  );
}

/** One tab (Index / MCX / Stocks) in the symbol picker's tab bar — real icon + label + count, active tab underlined. */
function SymbolTab({ icon: Icon, label, count, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 text-[0.75rem] font-bold border-b-2 transition cursor-pointer ${
        active
          ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
          : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
      }`}
    >
      <Icon size={13} className="shrink-0" />
      <span>{label}</span>
      <span className="text-[0.625rem] font-normal text-gray-400">({count})</span>
    </button>
  );
}

/** Labelled group header used only while a search query is active (spans every category at once, so tabs don't apply). */
function SymbolCategoryGroup({ icon: Icon, label, children }) {
  return (
    <div className="border-b border-gray-100 dark:border-white/5 last:border-b-0">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[0.6875rem] font-extrabold text-gray-500 dark:text-gray-400">
        <Icon size={12} className="shrink-0" />
        <span>{label}</span>
      </div>
      <div className="pb-1">{children}</div>
    </div>
  );
}

// Option-chain column toggles — same idea as StrategyBuilder.jsx's
// DEFAULT_COLUMNS. Defaults match the table's original fixed layout (Call/Put
// Delta + LTP + OI each side); Greeks/IV start hidden. All fields are already
// returned per-strike by simulatorController.js's /chain endpoint.
const DEFAULT_COLUMNS = {
  oi: true, callDelta: true, putDelta: true, iv: false,
  theta: false, vega: false, gamma: false, lot: false, oiChange: false,
};

// ATM Based On choices — same idea as StrategyBuilder.jsx's atmBasis.
const ATM_BASIS_OPTIONS = [
  ["spot", "Spot"],
  ["future", "Future"],
  ["synth", "Synth Future"],
];

// Small iOS-style toggle switch standing in for a plain checkbox in the
// Chain Settings panel — same visual language as the reference design.
function ToggleSwitch({ checked, onChange, label }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 py-1 text-xs text-gray-700 dark:text-gray-300">
      <span className="select-none font-medium">{label}</span>
      <button
        type="button"
        onClick={onChange}
        aria-pressed={checked}
        className={`relative inline-flex h-[18px] w-8 shrink-0 appearance-none items-center rounded-full border-0 p-0 outline-none transition-colors cursor-pointer ${
          checked ? "bg-emerald-600" : "bg-gray-300 dark:bg-white/15"
        }`}
      >
        <span
          className={`absolute left-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-[14px]" : "translate-x-0"
          }`}
        />
      </button>
    </label>
  );
}

function formatDelta(value) {
  return value == null || Number.isNaN(value) ? "-" : Number(value).toFixed(2);
}

// --- Historical carry-forward -------------------------------------------
// option_chain_history stores one row per (strike, minute) only when that
// contract actually printed that minute. Scrubbing to a minute where a
// strike (or one of its fields) has no stored row previously showed a blank
// "-" gap. Instead we now carry the last value seen earlier in this
// session forward and flag it with an amber ⚠ (StaleBadge) — "this contract
// stopped printing, here's its last known price", the same cue the live
// Strategy Builder uses for a strike that stopped ticking.
const CARRY_FIELDS = ["ltp", "oi", "oiChange", "iv", "volume", "delta", "gamma", "theta", "vega"];

// Fold a fresh snapshot's real (non-null) values into the running
// last-good map (strike -> { ce:{field:value}, pe:{...} }). Mutates `lastGood`.
function absorbLastGood(lastGood, rows) {
  for (const r of rows || []) {
    let entry = lastGood.get(r.strike);
    if (!entry) {
      entry = { ce: {}, pe: {} };
      lastGood.set(r.strike, entry);
    }
    for (const side of ["ce", "pe"]) {
      const s = r[side];
      if (!s) continue;
      for (const f of CARRY_FIELDS) {
        if (s[f] != null) entry[side][f] = s[f];
      }
    }
  }
}

// Build display rows for the scrubbed minute: real value where the snapshot
// has one, else the last-good value marked stale (`ce._<field>Stale` +
// `ce._stale`), else null. Strikes only present in history (not this
// snapshot) are still shown, fully carried-forward.
function carryForwardRows(newRows, lastGood) {
  const byStrike = new Map((newRows || []).map((r) => [r.strike, r]));
  const strikes = [...new Set([...byStrike.keys(), ...lastGood.keys()])].sort((a, b) => a - b);
  return strikes.map((strike) => {
    const fresh = byStrike.get(strike);
    const prev = lastGood.get(strike);
    const out = { strike, ce: {}, pe: {}, _anyStale: false };
    for (const side of ["ce", "pe"]) {
      const f = fresh?.[side] || {};
      const p = prev?.[side] || {};
      const o = out[side];
      let staleAny = false;
      for (const field of CARRY_FIELDS) {
        if (f[field] != null) {
          o[field] = f[field];
        } else if (p[field] != null) {
          o[field] = p[field];
          o[`_${field}Stale`] = true;
          staleAny = true;
        } else {
          o[field] = null;
        }
      }
      o._stale = staleAny;
      if (staleAny) out._anyStale = true;
    }
    return out;
  });
}

// All date math below follows CLAUDE.md Gotcha #12: plain 'YYYY-MM-DD'
// string parsing via explicit Date.UTC, never `new Date(nonISOString)` or
// local-timezone Date methods.
function daysBetween(fromStr, toStr) {
  if (!fromStr || !toStr) return null;
  const [fy, fm, fd] = fromStr.split("-").map(Number);
  const [ty, tm, td] = toStr.split("-").map(Number);
  return Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) /
      (24 * 60 * 60 * 1000),
  );
}

function formatExpiryShort(sqlDate) {
  if (!sqlDate) return "";
  const [, m, d] = sqlDate.split("-").map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

function formatDateTimeLabel(dateStr, timeStr) {
  if (!dateStr) return "Pick a date";
  const [y, m, d] = dateStr.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const time = timeStr ? String(timeStr).slice(0, 5) : "";
  return `${weekday}, ${d} ${MONTHS_SHORT[m - 1]}, ${y}${time ? " " + time : ""}`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function ymdToStr(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

// Cosmetic-only "today" (IST) for the calendar's Holiday-dot check below —
// a future day with no stored data yet isn't a holiday, it just hasn't
// happened. Plain string comparison, not a data-integrity date parse, so
// this doesn't fall under Gotcha #12's "no new Date(nonISOString)" rule.
function todayIstDateStr() {
  const istMs = Date.now() + 5.5 * 60 * 60 * 1000;
  const d = new Date(istMs);
  return ymdToStr(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function timeToSeconds(t) {
  const [h, m, s] = String(t).split(":").map(Number);
  return h * 3600 + m * 60 + (s || 0);
}

function nearestTime(times, targetSeconds) {
  if (!times || !times.length) return null;
  let best = times[0];
  let bestDiff = Infinity;
  for (const t of times) {
    const diff = Math.abs(timeToSeconds(t) - targetSeconds);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = t;
    }
  }
  return best;
}

function isWeekdayDate(y, m, d) {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

// Wall-clock (IST) instant → UTC ms, for pricing "as of" a historical replay
// moment instead of the real clock (see yearsToExpiry's optional `fromMs`).
function istWallClockToUtcMs(dateStr, timeStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm, ss] = (timeStr || "09:15:00").split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, ss || 0) - 5.5 * 60 * 60 * 1000;
}

function legFromRow(row, right, action, expiry, lotSize, date, time) {
  const side = right === "CE" ? row.ce : row.pe;
  return {
    id: ++legIdCounter,
    action,
    type: right,
    strike: row.strike,
    premium: side?.ltp ?? 0,
    qty: 1,
    lotSize,
    iv: side?.iv,
    delta: side?.delta,
    gamma: side?.gamma,
    theta: side?.theta,
    vega: side?.vega,
    expiry, // which expiry this leg's premium/greeks came from — see payoff.js
    date, // trade_date when entered (e.g. "2026-10-23")
    time, // trade_time when entered (e.g. "09:15:00")
    active: true, // unchecked in the Positions table = kept but excluded from payoff/metrics
  };
}

// A futures leg, from the FUT dropdown's Buy/Sell buttons. `type: "FUT"` —
// payoff.js treats it as a plain linear (delta=1, no gamma/theta/vega)
// instrument: payoff per unit = price - premium (buy) / premium - price
// (sell), no strike/intrinsic-value kink, no IV repricing. `strike` is left
// null (futures aren't struck); `expiry` is still the real contract expiry,
// since a leg's evaluation-expiry logic in payoff.js keys off that field.
function legFromFuture(fut, action, lotSize, date, time) {
  return {
    id: ++legIdCounter,
    action,
    type: "FUT",
    strike: null,
    premium: fut?.ltp ?? 0,
    qty: 1,
    lotSize,
    iv: null,
    delta: 1,
    gamma: 0,
    theta: 0,
    vega: 0,
    expiry: fut?.expiry,
    date,
    time,
    active: true,
  };
}

export function isLegUpcoming(leg, currDate, currTime) {
  if (!leg) return false;

  // Support both isLegUpcoming(leg, currDate, currTime) and legacy isLegUpcoming(leg, currTime)
  let actualDate = currDate;
  let actualTime = currTime;
  if (currTime === undefined && typeof currDate === "string" && currDate.includes(":")) {
    actualDate = null;
    actualTime = currDate;
  }

  const legDate = leg.date;
  const legTime = leg.time;

  // 1. If leg has entry date and current simulator date is set (YYYY-MM-DD format):
  if (legDate && actualDate && actualDate.length === 10 && legDate.length === 10) {
    if (actualDate < legDate) {
      // Current simulator date is before entry date -> Future trade -> UPCOMING!
      return true;
    }
    if (actualDate > legDate) {
      // Current simulator date is after entry date -> Already entered in past -> NOT upcoming!
      return false;
    }
    // actualDate === legDate: fall through to check time within same day
  }

  // 2. Same day comparison (or when date comparison is neutral):
  if (legTime && actualTime) {
    const cTime = String(actualTime).slice(0, 5);
    const lTime = String(legTime).slice(0, 5);
    return cTime < lTime;
  }

  return false;
}

// Which SL/TG level (option price, stockmojo-style) this minute's price
// crosses for a leg, if any. SELL: SL above entry / target below; BUY: the
// reverse. Returns "stop_loss" | "target" | null.
export function slTgCrossing(leg, ltp) {
  if (ltp == null || leg.exit) return null;
  const sell = leg.action === "sell";
  if (leg.slPrice != null && (sell ? ltp >= leg.slPrice : ltp <= leg.slPrice)) return "stop_loss";
  if (leg.tgPrice != null && (sell ? ltp <= leg.tgPrice : ltp >= leg.tgPrice)) return "target";
  return null;
}

// Margin in the compact Indian form stockmojo shows (1.69L, 2.4Cr).
function formatMarginCompact(v) {
  if (v == null || !Number.isFinite(v) || v === 0) return "₹0";
  const a = Math.abs(v);
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `₹${(v / 1e5).toFixed(2)}L`;
  return formatPrice(v);
}

// Open interest in the compact Indian form the FUT dropdown shows (1.6Cr, 12.3L).
function formatOiCompact(v) {
  if (v == null || !Number.isFinite(v) || v === 0) return "—";
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(2)}L`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}

let toastIdCounter = 0;

// `embeddedSymbol` / `hideChrome` are set only when Simulator is rendered
// *inside* Strategy Builder's "Historical" mode (see StrategyBuilder.jsx) —
// the symbol then follows Strategy Builder's picker and Simulator's own
// symbol pill + page chrome are hidden. With no props it's the standalone
// /simulator page, unchanged.
export default function Simulator({ embeddedSymbol, hideChrome = false } = {}) {
  // Deep-linked from Option Chain's "Historical"/"Previous day" controls:
  // ?symbol=BANKNIFTY opens on that symbol instead of always NIFTY, and
  // ?jump=prev selects the previous trading day (dates[1]) instead of the
  // latest one on first load. Consumed once — a later manual symbol switch
  // via the picker shouldn't keep re-applying "prev".
  const [searchParams, setSearchParams] = useSearchParams();
  const initialJumpRef = useRef(embeddedSymbol ? null : searchParams.get("jump"));
  const atmRowRef = useRef(null);
  const chainScrollRef = useRef(null);
  const raf2Ref = useRef(null);
  // Running last-good value per (strike, side, field) for the currently
  // viewed symbol/date/expiry — powers historical carry-forward while
  // scrubbing (see carryForwardRows). Reset whenever the underlying series
  // changes (loadChain).
  const lastGoodChainRef = useRef(new Map());
  // When embedded, the symbol is Strategy Builder's — it passes a matching
  // `key` so this component remounts (and re-initialises here) on a symbol
  // change, rather than needing a sync effect.
  const initialSymbol = embeddedSymbol || searchParams.get("symbol")?.toUpperCase() || "NIFTY";
  const [symbol, setSymbol] = useState(initialSymbol);
  const [dates, setDates] = useState([]); // DESC (most recent first), per /dates
  const [datesLoaded, setDatesLoaded] = useState(false); // distinguishes "still fetching" from "fetched, genuinely empty"
  const [sparseDates, setSparseDates] = useState([]); // dates with only 1 stored snapshot (EOD-only, no scrubbing)
  const [dateStatus, setDateStatus] = useState({}); // minute option/OHLCV availability per date
  const [selectedDate, setSelectedDate] = useState("");
  const [chainData, setChainData] = useState(null); // metadata holder: expiries/times/selectedExpiry
  const [liveChain, setLiveChain] = useState(null); // chain rows at whichever instant is being viewed
  const [chainError, setChainError] = useState(null);
  const [scrubError, setScrubError] = useState(null); // -1m/+5m/etc failures — previously swallowed silently
  const [legs, setLegs] = useState(() => loadSavedLegs(initialSymbol));
  useEffect(() => {
    saveLegs(symbol, legs);
  }, [symbol, legs]);
  const [upcomingPositions, setUpcomingPositions] = useState(() =>
    loadUpcomingPositions(initialSymbol)
  );
  useEffect(() => {
    saveUpcomingPositions(symbol, upcomingPositions);
  }, [symbol, upcomingPositions]);
  const [tab, setTab] = useState("positions"); // 'positions' | 'greeks' | 'upcoming'
  const [chartTab, setChartTab] = useState("payoff"); // 'payoff' | 'strategy' | 'nifty' | 'combined'
  const [payoffSettingsOpen, setPayoffSettingsOpen] = useState(false);
  const [whatIfSpotPct, setWhatIfSpotPct] = useState(0); // -10..+10 (%)
  const [whatIfDaysForward, setWhatIfDaysForward] = useState(0); // 0..daysToExpiry
  const [whatIfIvShift, setWhatIfIvShift] = useState(0); // -20..+20 (vol points)
  const [rewardRiskOrder, setRewardRiskOrder] = useState(false);
  // Underlying lightweight-charts instances, exposed via forwardRef, so the
  // "combined" tab can sync crosshair + pan/zoom between the two separate
  // chart instances (StrategyChart's candles aren't a pane inside
  // CandlestickChart or vice versa — they're two independent charts that
  // need to be told to move together, see the sync effect below).
  const strategyChartRef = useRef(null);
  const niftyChartRef = useRef(null);

  const [savedOpen, setSavedOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  // Holds the symbol the user is trying to switch TO while the mandatory
  // "you will lose your progress" confirm is open; null means no switch is
  // pending. Set by requestSymbolSwitch, consumed by the ConfirmDialog below.
  const [pendingSwitchSymbol, setPendingSwitchSymbol] = useState(null);
  const [mobileView, setMobileView] = useState("all"); // 'all' | 'chain' | 'payoff' | 'positions' | 'upcoming'
  const [legsTopFirst, setLegsTopFirst] = useState(true);
  const [slTgEditId, setSlTgEditId] = useState(null);
  // SL/TG hit notifications (top-right stack) — see TradeAlertToasts.
  const [tradeToasts, setTradeToasts] = useState([]);
  const dismissToast = useCallback((id) => setTradeToasts((prev) => prev.filter((t) => t.id !== id)), []);

  const [columns, setColumns] = useState(DEFAULT_COLUMNS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expiryDropdownOpen, setExpiryDropdownOpen] = useState(false);
  const [atmBasis, setAtmBasis] = useState("spot"); // 'spot' | 'future' | 'synth'
  const [showAtmDistance, setShowAtmDistance] = useState(false);

  function toggleColumn(key) {
    setColumns((prev) => ({ ...prev, [key]: !prev[key] }));
  }
  function resetChainSettings() {
    setColumns(DEFAULT_COLUMNS);
    setAtmBasis("spot");
    setShowAtmDistance(false);
  }

  const [replayData, setReplayData] = useState(null);
  const [replayError, setReplayError] = useState(null);
  // Auto-preview of the strategy's real per-minute P&L for the selected day,
  // shown on the "Strategy Chart" / combined tabs the moment legs exist —
  // so the chart always reflects the strategy you've built WITHOUT first
  // clicking "Run Simulation" (that button still gates scrub/autoplay and
  // locking the legs). Same replay endpoint, just fetched automatically and
  // never used as the "legs are locked" signal — that stays `replayData`.
  const [previewReplay, setPreviewReplay] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [squareOffAlert, setSquareOffAlert] = useState(null); // { reason, leg, time } | null — SL/TG hit during playback
  const alertedExitsRef = useRef(new Set()); // leg keys already alerted this replay run, so scrubbing back/forth doesn't re-fire

  // Syncs crosshair + visible time range between StrategyChart and
  // CandlestickChart's underlying lightweight-charts instances when the
  // "combined" tab shows both — they're two independent chart instances
  // (not panes within one chart), so nothing links them by default. Both
  // charts mount fresh whenever this tab becomes active; a short retry loop
  // handles the brief window before both instances exist, rather than
  // threading extra "chart ready" state through two separate children.
  useEffect(() => {
    if (chartTab !== "combined") return;
    let cancelled = false;
    let retryTimer = null;
    let unsubscribers = [];

    function trySubscribe() {
      if (cancelled) return;
      const chartA = strategyChartRef.current?.getChart();
      const chartB = niftyChartRef.current?.getChart();
      const seriesA = strategyChartRef.current?.getSeries();
      const seriesB = niftyChartRef.current?.getSeries();
      if (!chartA || !chartB || !seriesA || !seriesB) {
        retryTimer = setTimeout(trySubscribe, 150);
        return;
      }

      let syncingCrosshair = false;
      function linkCrosshair(sourceChart, targetChart, targetSeries) {
        const handler = (param) => {
          if (syncingCrosshair) return;
          syncingCrosshair = true;
          if (param.time == null) {
            targetChart.clearCrosshairPosition();
          } else {
            const price = param.seriesData?.get(param.seriesData.keys().next().value)?.close
              ?? param.seriesData?.get(param.seriesData.keys().next().value)?.value;
            if (price != null) targetChart.setCrosshairPosition(price, param.time, targetSeries);
          }
          syncingCrosshair = false;
        };
        sourceChart.subscribeCrosshairMove(handler);
        return () => sourceChart.unsubscribeCrosshairMove(handler);
      }

      let syncingRange = false;
      function linkTimeRange(sourceChart, targetChart) {
        const handler = (range) => {
          if (syncingRange || !range) return;
          syncingRange = true;
          targetChart.timeScale().setVisibleLogicalRange(range);
          syncingRange = false;
        };
        sourceChart.timeScale().subscribeVisibleLogicalRangeChange(handler);
        return () => sourceChart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
      }

      unsubscribers = [
        linkCrosshair(chartA, chartB, seriesB),
        linkCrosshair(chartB, chartA, seriesA),
        linkTimeRange(chartA, chartB),
        linkTimeRange(chartB, chartA),
      ];
    }

    trySubscribe();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [chartTab, replayData, previewReplay, selectedDate]);

  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [moveKey, setMoveKey] = useState("1m");
  const [everyKey, setEveryKey] = useState("1s");
  const [speedOpen, setSpeedOpen] = useState(false);

  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarYm, setCalendarYm] = useState(null); // { y, m } (m: 1-12), which month the popover shows
  // {date: holidayName} for whichever year the calendar is currently
  // showing (plus a year either side, since a month grid can show
  // leading/trailing days from the adjacent year — see calendarDays).
  // Only years actually seeded in `nse_holidays` come back populated; an
  // un-seeded year's holidays just fall back to the generic "Exchange
  // Holiday" tooltip below, never a guessed name.
  const [holidayNames, setHolidayNames] = useState({});
  useEffect(() => {
    if (!calendarYm) return;
    fetchNseHolidays([calendarYm.y - 1, calendarYm.y, calendarYm.y + 1])
      .then(setHolidayNames)
      .catch(() => setHolidayNames({}));
  }, [calendarYm?.y]);
  const [pendingDate, setPendingDate] = useState(null); // day picked in the popover, not applied until OK
  const [pendingTime, setPendingTime] = useState(null); // nearest REAL stored time to whatever hour/minute is picked
  const [pendingHour, setPendingHour] = useState(null); // "HH" the user clicked — purely visual selection
  const [pendingMinute, setPendingMinute] = useState(null); // "MM" the user clicked — purely visual selection
  const [pendingTimes, setPendingTimes] = useState([]); // real stored snapshot times for pendingDate
  // Hour/minute picker auto-centering — 60 minutes in a small scrollable
  // column previously always opened scrolled to the top, forcing the user to
  // hunt down the currently-selected hour/minute by hand every time. These
  // refs let centerActiveTimeButtons() (below) scroll each column to its own
  // active item, scoped to the column's own scroll container only (same
  // "don't use scrollIntoView" reasoning as scrollToAtm elsewhere in this
  // file — the native version walks up every scrollable ancestor including
  // the page itself).
  const hourListRef = useRef(null);
  const minuteListRef = useRef(null);
  const activeHourBtnRef = useRef(null);
  const activeMinuteBtnRef = useRef(null);

  // Every symbol with real data (indices + the ~280 F&O stocks Bhavcopy/
  // Breeze backfilled) — same endpoint the live Option Chain's Select Asset
  // dropdown uses. Falls back to the original 3 indices if this fails, so
  // symbol switching still works even if the list endpoint is down.
  const [symbolList, setSymbolList] = useState({ indices: SYMBOLS, stocks: [], mcx: MCX_SYMBOLS });
  useEffect(() => {
    fetchSymbolList()
      .then((res) =>
        setSymbolList({
          indices: res.indices?.length ? res.indices : SYMBOLS,
          stocks: res.stocks || [],
          mcx: res.mcx?.length ? res.mcx : MCX_SYMBOLS,
        }),
      )
      .catch(() => { /* keep the fallback list */ });
  }, []);

  // Symbol pill + searchable dropdown — same pattern as StrategyBuilder.jsx.
  const [favorites, setFavorites] = useState(loadFavorites);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [expandedCategory, setExpandedCategory] = useState("index"); // 'index' | 'mcx' | 'stocks' | null
  // Mini contract-chart popup, opened from the small chart icon on hover.
  const [chartModal, setChartModal] = useState(null); // { strike, right } | null

  // FUT dropdown (Expiry | LTP | Lots table) — click the FUT figure in the
  // header to see every stored future contract for this instant, not just
  // the nearest one. Selecting a row just changes which contract's price is
  // shown in the FUT figure (cosmetic — doesn't affect legs/payoff).
  const [futDropdownOpen, setFutDropdownOpen] = useState(false);
  const [futList, setFutList] = useState([]);
  const [futListLoading, setFutListLoading] = useState(false);
  const [selectedFutExpiry, setSelectedFutExpiry] = useState(null);
  // The SPOT/VIX/FUT row's container needs `overflow-x-auto` (so it scrolls
  // on narrow screens) — per the CSS spec that forces overflow-y to also
  // clip ("if one axis is visible and the other isn't, visible computes to
  // auto"), which silently clipped this dropdown's absolutely-positioned
  // panel even though the click handler fired fine (no JS error, state did
  // toggle — it just never became visible). Rendered through a portal into
  // document.body instead, positioned from the trigger button's own
  // bounding rect, so it's no longer a descendant of that clipping ancestor.
  const futButtonRef = useRef(null);
  const [futDropdownPos, setFutDropdownPos] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
    } catch {
      /* localStorage unavailable (private mode, etc) — favorites just won't persist */
    }
  }, [favorites]);

  const filteredIndices = useMemo(
    () => symbolList.indices.filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
    [symbolList, pickerQuery],
  );
  const filteredStocks = useMemo(
    () => symbolList.stocks.filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
    [symbolList, pickerQuery],
  );
  const filteredMcx = useMemo(
    () => (symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
    [symbolList, pickerQuery],
  );

  function toggleCategory(key) {
    setExpandedCategory(key);
  }

  // Chevrons cycle through favorites only; the pill opens the full
  // searchable dropdown to jump anywhere. Switching never applies instantly —
  // requestSymbolSwitch below gates it behind the mandatory "you will lose
  // your progress" confirm (positions are never carried across a switch, see
  // pendingSwitchSymbol's onConfirm).
  function requestSymbolSwitch(next) {
    if (next === symbol) return;
    setPendingSwitchSymbol(next);
  }

  function cycleSymbol(dir) {
    if (favorites.length < 2) return;
    const idx = favorites.indexOf(symbol);
    const base = idx >= 0 ? idx : 0;
    const next = favorites[(base + dir + favorites.length) % favorites.length];
    requestSymbolSwitch(next);
  }

  function pickSymbol(sym) {
    requestSymbolSwitch(sym);
    setPickerOpen(false);
    setPickerQuery("");
  }

  function toggleFavorite(sym) {
    setFavorites((prev) => (prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]));
  }

  // Reset everything when the symbol changes. The legs/upcoming-positions
  // clear only runs when `symbol` actually differs from the last value this
  // effect saw — comparing against a stored previous value, not a one-shot
  // "have I run yet" flag, because React 18 StrictMode double-invokes this
  // effect once in dev (mount → cleanup → mount again) with `symbol`
  // unchanged; a one-shot flag misreads that phantom second run as a real
  // switch and wipes legs right after a same-symbol page refresh. Comparing
  // the actual value stays correct across the double-invoke since `symbol`
  // is identical both times. A true switch (gated by the mandatory confirm
  // in requestSymbolSwitch) always discards progress — never restore a prior
  // symbol's saved legs/positions.
  const prevSymbolRef = useRef(symbol);
  useEffect(() => {
    const isSwitch = prevSymbolRef.current !== symbol;
    prevSymbolRef.current = symbol;
    setDates([]);
    setDatesLoaded(false);
    setSparseDates([]);
    setDateStatus({});
    setSelectedDate("");
    setChainData(null);
    setLiveChain(null);
    setChainError(null);
    setScrubError(null);
    if (isSwitch) {
      setLegs([]);
      setUpcomingPositions([]);
    }
    setReplayData(null);
    setReplayError(null);
    setChartTab("payoff");
    setCalendarYm(null);
    setChartModal(null);
    setFutDropdownOpen(false);
    setFutList([]);
    setSelectedFutExpiry(null);
    lastGoodChainRef.current = new Map();
    fetchSimulatorDates(symbol)
      .then((res) => {
        setDates(res.dates);
        setSparseDates(res.sparseDates || []);
        setDateStatus(res.dateStatus || {});
        if (res.dates.length) {
          // Auto-select the most recent day with stored data so the left
          // chain box isn't blank on first load — previously it stayed
          // empty until the user manually opened the calendar and picked
          // a day, even though we already know the latest available date.
          // Fetches directly (not via selectDate/loadChain) to avoid
          // closing over this render's stale `chainData` from the
          // previous symbol when switching symbols.
          // ?jump=prev (from Option Chain's "Previous day" control) picks
          // the day before that instead — consumed once, then stripped from
          // the URL so a later manual symbol switch doesn't reapply it.
          const wantsPrevDay = initialJumpRef.current === "prev";
          const targetDate = wantsPrevDay && res.dates[1] ? res.dates[1] : res.dates[0];
          if (wantsPrevDay) {
            initialJumpRef.current = null;
            setSearchParams((prev) => {
              const next = new URLSearchParams(prev);
              next.delete("jump");
              return next;
            }, { replace: true });
          }
          const [y, m] = targetDate.split("-").map(Number);
          setCalendarYm({ y, m });
          setSelectedDate(targetDate);
          fetchSimulatorChain(symbol, { date: targetDate })
            .then((chainRes) => {
              setChainData(chainRes);
              setLiveChain(chainRes);
            })
            .catch((err) => setChainError(err.message));
        }
      })
      .catch((err) => setChainError(err.message))
      .finally(() => setDatesLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  function shiftCalendarMonth(dir) {
    setCalendarYm((prev) => {
      if (!prev) return prev;
      let { y, m } = prev;
      m += dir;
      if (m > 12) { m = 1; y += 1; }
      if (m < 1) { m = 12; y -= 1; }
      return { y, m };
    });
  }

  function shiftCalendarYear(dir) {
    setCalendarYm((prev) => (prev ? { y: prev.y + dir, m: prev.m } : prev));
  }

  const availableDateSet = useMemo(() => new Set(dates), [dates]);
  const sparseDateSet = useMemo(() => new Set(sparseDates), [sparseDates]);
  const TODAY_IST = useMemo(() => todayIstDateStr(), []);
  const dayExpirySet = useMemo(() => new Set(chainData?.expiries || []), [chainData]);

  // Full 6x7 grid including muted/disabled leading & trailing days from the
  // adjacent months, so the calendar always looks like a real month grid.
  const calendarDays = useMemo(() => {
    if (!calendarYm) return [];
    const { y, m } = calendarYm;
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const prevDaysInMonth = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    const cells = [];
    for (let i = firstWeekday - 1; i >= 0; i--) {
      cells.push({ day: prevDaysInMonth - i, inMonth: false, y: m === 1 ? y - 1 : y, m: m === 1 ? 12 : m - 1 });
    }
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, inMonth: true, y, m });
    let nextDay = 1;
    while (cells.length % 7 !== 0) {
      cells.push({ day: nextDay, inMonth: false, y: m === 12 ? y + 1 : y, m: m === 12 ? 1 : m + 1 });
      nextDay++;
    }
    return cells;
  }, [calendarYm]);

  // Time picker for whichever day is currently pending in the popover — ALL
  // hours across the NSE trading day (09:15-15:30) and all minutes 00-59 are
  // always shown, regardless of how sparse that particular day's stored data
  // actually is (a day with only two recorded snapshots, e.g. 15:15/15:30,
  // must not collapse the picker down to a single hour). Whatever the user
  // clicks resolves to the NEAREST real stored snapshot, same "nearest wins"
  // rule the -1m/+5m/etc scrubber buttons already use, so every clickable
  // time shows real data even when most of the day has no stored row.
  const MARKET_HOURS = useMemo(() => ["09", "10", "11", "12", "13", "14", "15"], []);
  const ALL_MINUTES = useMemo(() => Array.from({ length: 60 }, (_, i) => pad2(i)), []);
  const pendingHours = MARKET_HOURS;

  function resolvePendingTime(hour, minute) {
    if (!pendingTimes.length || !hour || minute == null) return;
    const target = timeToSeconds(`${hour}:${minute}:00`);
    const match = nearestTime(pendingTimes, target);
    if (match) setPendingTime(match);
  }

  function fetchPendingTimes(date) {
    fetchSimulatorChain(symbol, { date, expiry: chainData?.selectedExpiry })
      .then((res) => {
        const times = res.times || [];
        const initial = times[0] || null;
        setPendingTimes(times);
        setPendingTime(initial);
        setPendingHour(initial ? String(initial).slice(0, 2) : null);
        setPendingMinute(initial ? String(initial).slice(3, 5) : null);
      })
      .catch(() => {
        setPendingTimes([]);
        setPendingHour(null);
        setPendingMinute(null);
      });
  }

  function openCalendar() {
    const initDate = selectedDate || dates[0] || null;
    setPendingDate(initDate);
    const initTime = currentTime || null;
    setPendingTime(initTime);
    setPendingHour(initTime ? String(initTime).slice(0, 2) : null);
    setPendingMinute(initTime ? String(initTime).slice(3, 5) : null);
    if (initDate && initDate === selectedDate && chainData?.times?.length) {
      setPendingTimes(chainData.times);
    } else if (initDate) {
      fetchPendingTimes(initDate);
    } else {
      setPendingTimes([]);
    }
    if (initDate) {
      const [y, m] = initDate.split("-").map(Number);
      setCalendarYm({ y, m });
    }
    setCalendarOpen(true);
  }

  function pickCalendarDay(dateStr) {
    setPendingDate(dateStr);
    fetchPendingTimes(dateStr);
  }

  function pickHour(hour) {
    setPendingHour(hour);
    resolvePendingTime(hour, pendingMinute || "00");
  }

  function pickMinute(minute) {
    setPendingMinute(minute);
    resolvePendingTime(pendingHour || pendingHours[0], minute);
  }

  function confirmCalendarSelection() {
    if (pendingDate) selectDate(pendingDate, pendingTime);
    setCalendarOpen(false);
  }

  // Scrolls the hour/minute columns so the currently pending selection sits
  // centered instead of wherever the browser's default scroll position
  // happens to land — same "scroll the container, not the page" technique as
  // scrollToAtm (see its comment above for why not scrollIntoView). Re-runs
  // whenever the popover is open and the pending hour/minute changes — on
  // first open (populated once fetchPendingTimes resolves) AND on every
  // manual hour/minute click, so the active item never drifts out of view.
  useEffect(() => {
    if (!calendarOpen) return;
    const raf = requestAnimationFrame(() => {
      const hourContainer = hourListRef.current;
      const hourBtn = activeHourBtnRef.current;
      if (hourContainer && hourBtn) {
        hourContainer.scrollTo({ top: Math.max(0, hourBtn.offsetTop - hourContainer.clientHeight / 2 + hourBtn.clientHeight / 2), behavior: "instant" });
      }
      const minuteContainer = minuteListRef.current;
      const minuteBtn = activeMinuteBtnRef.current;
      if (minuteContainer && minuteBtn) {
        minuteContainer.scrollTo({ top: Math.max(0, minuteBtn.offsetTop - minuteContainer.clientHeight / 2 + minuteBtn.clientHeight / 2), behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [calendarOpen, pendingHour, pendingMinute]);

  function loadChain(date, expiry, time) {
    setChainError(null);
    setScrubError(null); // a fresh full chain load supersedes any earlier scrub failure
    setFutList([]);
    setSelectedFutExpiry(null);
    // New series (different day/expiry) — start carry-forward from scratch.
    lastGoodChainRef.current = new Map();
    fetchSimulatorChain(symbol, { date, expiry, time })
      .then((res) => {
        absorbLastGood(lastGoodChainRef.current, res.rows);
        setChainData(res);
        setLiveChain(res);
      })
      .catch((err) => {
        setChainError(err.message);
        setChainData(null);
        setLiveChain(null);
      });
  }

  function selectDate(date, time) {
    // Changed 2026-09-13, per explicit user decision: a position built for
    // one date now stays OPEN across date navigation (same "just keep the
    // legs, reprice against whatever's loaded" model Strategy Builder uses
    // for symbol/expiry navigation — no per-date archiving). Previously this
    // auto-archived whatever was in `legs` into the read-only "Upcoming
    // Positions" journal and cleared it the moment the date changed, which
    // made a placed position vanish the instant you moved forward/back a
    // day instead of showing that day's P&L — the actual behavior wanted.
    // `legs` is intentionally left untouched here; loadChain() below re-seeds
    // chainData for the new date, and the existing live-lookup-by-strike
    // logic (displayRows/legLivePnl) reprices each leg against it exactly
    // the way it already does for expiry navigation (see selectExpiry).
    // archiveCurrentPosition() below is now the only way anything reaches
    // the Upcoming Positions journal — explicit, not automatic.
    setSelectedDate(date);
    setReplayData(null);
    setChartTab("payoff");
    if (date) {
      loadChain(date, chainData?.selectedExpiry, time);
      const [y, m] = date.split("-").map(Number);
      setCalendarYm({ y, m }); // keep the popover's month in sync with whatever got selected
    }
  }

  function jumpDate(dir) {
    // dates is DESC (index 0 = most recent); "+1d" moves toward more
    // recent (lower index), "-1d" moves toward older (higher index).
    const idx = dates.indexOf(selectedDate);
    if (idx < 0) return;
    const nextIdx = idx - dir;
    if (nextIdx < 0 || nextIdx >= dates.length) return;
    selectDate(dates[nextIdx]);
  }

  function selectExpiry(expiry) {
    // Positions the user already built are kept — see selectDate above.
    setReplayData(null);
    setChartTab("payoff");
    loadChain(selectedDate, expiry);
  }

  // The instant currently on screen, whichever mode we're in.
  const currentTime = replayData
    ? replayData.series[cursor]?.time
    : liveChain?.selectedTime || chainData?.selectedTime;

  // Legs saved/built while the chain's lot size was unknown carry no
  // lotSize — every ₹ figure (P&L, margin) would silently be per-share
  // (65x too small for NIFTY). Stamp the real lot size once it's known,
  // falling back to standard index lot sizes (50 for NIFTY, 15 for BANKNIFTY).
  const knownLotSize = chainData?.lotSize ?? liveChain?.lotSize ?? DEFAULT_INDEX_LOT_SIZES[symbol?.toUpperCase()] ?? 50;
  useEffect(() => {
    if (!knownLotSize) return;
    setLegs((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (!l.lotSize || (l.lotSize <= 1 && DEFAULT_INDEX_LOT_SIZES[symbol?.toUpperCase()])) {
          changed = true;
          return { ...l, lotSize: knownLotSize };
        }
        return l;
      });
      return changed ? next : prev;
    });
  }, [knownLotSize, symbol]);

  // Ensure every leg has an entry date (backfilled with selectedDate if missing from earlier storage)
  useEffect(() => {
    if (!selectedDate) return;
    setLegs((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (!l.date) {
          changed = true;
          return { ...l, date: selectedDate };
        }
        return l;
      });
      return changed ? next : prev;
    });
  }, [selectedDate]);

  // Legs partitioned by the current simulated date & minute:
  // - enteredLegs: legs entered at or before (selectedDate, currentTime)
  // - upcomingLegs: legs scheduled for a date/time in the future (relative to selectedDate, currentTime)
  const enteredLegs = useMemo(
    () => legs.filter((l) => !isLegUpcoming(l, selectedDate, currentTime)),
    [legs, selectedDate, currentTime],
  );
  const upcomingLegs = useMemo(
    () => legs.filter((l) => isLegUpcoming(l, selectedDate, currentTime)),
    [legs, selectedDate, currentTime],
  );

  // Legs the Positions table checkbox has left checked — the payoff curve,
  // Greeks, POP, and max-profit/loss below are recalculated from only these.
  // Squared-off legs (leg.exit) keep their realized P&L in the Positions
  // table but no longer count toward payoff / Greeks / margin.
  const activeLegs = useMemo(() => enteredLegs.filter((l) => l.active !== false && !l.exit), [enteredLegs]);

  // Right panel shows only Ready-Made Strategies until a trade exists —
  // Payoff/Strategy Chart/NIFTY Chart tabs only make sense once there's a position.
  const hasTrade = legs.length > 0;
  useEffect(() => {
    if (!hasTrade && chartTab !== "payoff") setChartTab("payoff");
  }, [hasTrade, chartTab]);

  const scrubInFlightRef = useRef(false);
  function scrubToTime(time) {
    if (!time || !chainData) return;
    if (replayData) {
      const idx = replayData.series.findIndex((p) => p.time === time);
      if (idx >= 0) {
        setPlaying(false);
        setCursor(idx);
      }
      return;
    }
    setScrubError(null);
    scrubInFlightRef.current = true;
    fetchSimulatorChain(symbol, {
      date: selectedDate,
      expiry: chainData.selectedExpiry,
      time,
    })
      .then((res) => {
        absorbLastGood(lastGoodChainRef.current, res.rows);
        setLiveChain({ ...res, rows: carryForwardRows(res.rows, lastGoodChainRef.current) });
      })
      .finally(() => {
        scrubInFlightRef.current = false;
      })
      .catch((err) => {
        // Previously swallowed silently — a scrub click that failed (bad
        // symbol, network hiccup, backend error) looked identical to one
        // that succeeded but landed on the same already-loaded minute,
        // which made real failures indistinguishable from "nothing to step
        // to". Surface it so the two cases are never confused again.
        console.error("[Simulator] scrubToTime failed", err);
        setScrubError(err.message || "Failed to load that time");
      });
  }

  function jumpTimeBy(deltaSeconds) {
    const times = chainData?.times || [];
    if (!times.length || !currentTime) return;
    const target = nearestTime(times, timeToSeconds(currentTime) + deltaSeconds);
    if (target === currentTime) {
      // Nothing to move to in that direction — most likely this day only
      // has a handful of stored snapshots. Make that explicit instead of
      // silently doing nothing (see onlySnapshotForDay note below the chain).
      console.debug("[Simulator] jumpTimeBy: nearest time is unchanged", { currentTime, deltaSeconds, times });
      return;
    }
    scrubToTime(target);
  }

  function jumpToStart() {
    const times = chainData?.times || [];
    if (times.length) scrubToTime(times[0]);
  }

  function jumpToEnd() {
    const times = chainData?.times || [];
    if (times.length) scrubToTime(times[times.length - 1]);
  }

  function addLeg(row, right, action) {
    if (replayData) return; // legs lock once a replay has been run
    const lotSize = knownLotSize;
    setLegs((prev) =>
      prev.length >= 6
        ? prev
        : [...prev, legFromRow(row, right, action, chainData?.selectedExpiry, lotSize, selectedDate, currentTime)],
    );
  }

  // Buy/Sell from the FUT dropdown — adds a futures leg (see legFromFuture)
  // that feeds into the same payoff/Greeks/Positions pipeline as an option
  // leg. `fut` is one row of `futList` ({ expiry, ltp, oi }); falls back to
  // the header's own displayed front-month contract when the dropdown
  // hasn't loaded a row list yet (e.g. clicked Buy/Sell before it finished
  // fetching — same instant price already shown in the FUT figure).
  function addFutureLeg(fut, action) {
    if (replayData) return;
    const contract = fut || { expiry: selectedFutExpiry ?? displayFutExpiry, ltp: displayFutPrice };
    if (contract.ltp == null || !contract.expiry) return;
    setLegs((prev) =>
      prev.length >= 6 ? prev : [...prev, legFromFuture(contract, action, knownLotSize, selectedDate, currentTime)],
    );
    setFutDropdownOpen(false);
  }

  // Fetches a DIFFERENT expiry's chain for the SAME already-selected
  // historical day — needed for calendar-spread presets, whose far leg comes
  // from a later expiry. Doesn't touch chainData/liveChain; returns rows only.
  function fetchExpiryRows(expiry) {
    return fetchSimulatorChain(symbol, { date: selectedDate, expiry }).then((res) => res.rows || []);
  }

  // FUT dropdown — fetches every stored future contract for the currently
  // viewed instant (not just the nearest one getFuturesAt already returns).
  function openFutDropdown() {
    if (futDropdownOpen) {
      setFutDropdownOpen(false);
      setFutDropdownPos(null);
      return;
    }
    const rect = futButtonRef.current?.getBoundingClientRect();
    if (rect) setFutDropdownPos({ top: rect.bottom + 6, left: rect.left });
    setFutDropdownOpen(true);
    if (!selectedDate || !currentTime) return;
    setFutListLoading(true);
    fetchSimulatorFutures(symbol, { date: selectedDate, time: currentTime })
      .then((res) => setFutList(res.futures || []))
      .catch(() => setFutList([]))
      .finally(() => setFutListLoading(false));
  }

  function removeLeg(id) {
    setLegs((prev) => prev.filter((l) => l.id !== id));
  }

  function updateQty(id, qty) {
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, qty: Math.max(1, qty) } : l)),
    );
  }

  // Positions table checkbox — doesn't delete the leg, just excludes it from
  // the payoff curve / Greeks / POP / max-profit-loss calculation below (see
  // the activeLegs filter in the payoff useMemo), same as a real what-if
  // toggle: the row and its live LTP/P&L stay visible either way.
  function toggleLegActive(id) {
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, active: !l.active } : l)),
    );
  }

  // Flips a leg's side in place (Buy <-> Sell) without deleting/re-adding it
  // — same convention as StrategyBuilder.jsx's identical function. Locked
  // once a replay has run, same as every other leg edit in this page (see
  // the `replayData` guards on updateQty/rollLegStrike/etc above).
  function toggleLegSide(id) {
    if (replayData) return;
    setLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, action: otherAction(l.action) } : l)),
    );
  }

  // Expiry dropdown in the Positions table — re-fetches that expiry's real
  // chain for the same historical day and carries the leg over to the
  // closest available strike (same strike if it still exists), pulling a
  // fresh entry premium/Greeks for the new contract rather than keeping the
  // old expiry's stale numbers.
  async function updateLegExpiry(id, newExpiry) {
    if (replayData) return;
    const leg = legs.find((l) => l.id === id);
    if (!leg || leg.expiry === newExpiry) return;
    if (leg.type === "FUT") return; // changing a futures leg's contract month isn't supported yet — see the Positions table's disabled select for this leg
    try {
      const rows = await fetchExpiryRows(newExpiry);
      if (!rows.length) return;
      const match =
        rows.find((r) => r.strike === leg.strike) ||
        rows.reduce((best, r) =>
          !best || Math.abs(r.strike - leg.strike) < Math.abs(best.strike - leg.strike) ? r : best,
        rows[0]);
      const side = leg.type === "CE" ? match.ce : match.pe;
      setLegs((prev) =>
        prev.map((l) =>
          l.id === id
            ? { ...l, expiry: newExpiry, strike: match.strike, premium: side?.ltp, iv: side?.iv, delta: side?.delta, gamma: side?.gamma, theta: side?.theta, vega: side?.vega }
            : l,
        ),
      );
    } catch (err) {
      console.error("[Simulator] updateLegExpiry failed", err);
    }
  }

  function updateLeg(id, patch) {
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  // Roll strike up/down by one row — only offered while the leg's expiry
  // matches the currently displayed chain (so the adjacent-strike lookup
  // comes from data already in memory, no extra fetch); a leg parked on a
  // different expiry (e.g. a calendar-spread preset's far leg) shows its
  // strike as plain text instead of guessing. Same pattern as
  // StrategyBuilder.jsx's rollLegStrike.
  function rollLegStrike(id, direction) {
    if (replayData) return;
    const leg = legs.find((l) => l.id === id);
    if (!leg || leg.type === "FUT" || leg.expiry !== chainData?.selectedExpiry) return;
    const sorted = [...displayRows].sort((a, b) => a.strike - b.strike);
    const idx = sorted.findIndex((r) => r.strike === leg.strike);
    const nextRow = sorted[idx + direction];
    const side = nextRow && (leg.type === "CE" ? nextRow.ce : nextRow.pe);
    if (!side || side.ltp == null) return; // no adjacent strike in that direction
    updateLeg(id, { strike: nextRow.strike, premium: side.ltp, iv: side.iv, delta: side.delta, gamma: side.gamma, theta: side.theta, vega: side.vega });
  }

  // Re-bases the entry price to the current LTP (zeroes out this leg's live
  // P&L going forward) — same as StrategyBuilder.jsx's Exit column refresh icon.
  function resetLegEntryToLtp(id) {
    if (replayData) return;
    const leg = legs.find((l) => l.id === id);
    if (!leg) return;
    let currentLtp;
    if (leg.type === "FUT") {
      currentLtp = leg.expiry === (selectedFutExpiry ?? displayFutExpiry) ? displayFutPrice : null;
    } else {
      const row = displayRows.find((r) => r.strike === leg.strike);
      currentLtp = row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : null;
    }
    if (currentLtp == null) return;
    updateLeg(id, { premium: currentLtp });
  }

  // SL/TG are option-price levels (stockmojo parity) checked every minute
  // the simulator lands on — stepping, Autoplay, or a replay run (backend
  // replay applies the same price rule). "Alert + Square Off" closes the leg
  // at that minute's real price; "Alert Only" just notifies. The old
  // %-of-notional fields are cleared when a price level is saved.
  function openSlTgModal(leg) {
    setSlTgEditId(leg.id);
  }

  function closeSlTgModal() {
    setSlTgEditId(null);
  }

  function saveSlTgModal(legId, { slPrice, tgPrice, sltgMode, slPercent, tgPercent }) {
    updateLeg(legId, { slPrice, tgPrice, sltgMode, slPercent: slPercent ?? null, tgPercent: tgPercent ?? null, sltgAlerted: {} });
    setSlTgEditId(null);
  }

  // Undo an SL/TG square-off (or a manual exit) — the leg is live again
  // from its original entry.
  function reopenLeg(id) {
    updateLeg(id, { exit: null, sltgAlerted: {} });
  }

  // Manually square off a single position at the current LTP / simulator time
  function squareOffLeg(id) {
    const leg = legs.find((l) => l.id === id);
    if (!leg || leg.exit) return;
    const isFutLeg = leg.type === "FUT";
    const row = isFutLeg ? null : displayRows.find((r) => r.strike === leg.strike);
    const liveLtp = isFutLeg
      ? (leg.expiry === (selectedFutExpiry ?? displayFutExpiry) ? displayFutPrice : null)
      : row
        ? leg.type === "CE"
          ? row.ce?.ltp
          : row.pe?.ltp
        : null;
    const exitPrice = leg.ltpOverride ?? liveLtp ?? leg.premium;
    updateLeg(id, {
      exit: {
        price: exitPrice,
        time: currentTime || "15:30:00",
        reason: "manual",
        date: selectedDate,
      },
    });
  }

  // Square off all open positions at once
  function squareOffAllLegs() {
    setLegs((prev) =>
      prev.map((leg) => {
        if (leg.exit) return leg;
        const isFutLeg = leg.type === "FUT";
        const row = isFutLeg ? null : displayRows.find((r) => r.strike === leg.strike);
        const liveLtp = isFutLeg
          ? (leg.expiry === (selectedFutExpiry ?? displayFutExpiry) ? displayFutPrice : null)
          : row
            ? leg.type === "CE"
              ? row.ce?.ltp
              : row.pe?.ltp
            : null;
        const exitPrice = leg.ltpOverride ?? liveLtp ?? leg.premium;
        return {
          ...leg,
          exit: {
            price: exitPrice,
            time: currentTime || "15:30:00",
            reason: "manual",
            date: selectedDate,
          },
        };
      })
    );
  }

  // Scales EVERY leg's lot count by the same delta at once (min 1) — same as
  // StrategyBuilder.jsx's bulkAdjustLots.
  function bulkAdjustLots(delta) {
    if (replayData) return;
    setLegs((prev) => prev.map((l) => ({ ...l, qty: Math.max(1, l.qty + delta) })));
  }

  // "Select All" toggles every leg's payoff-inclusion checkbox at once —
  // Simulator's per-leg checkbox already means something (included in
  // payoff/replay), unlike StrategyBuilder's purely cosmetic selection, so
  // this reuses that same `active` flag rather than adding a second,
  // meaningless checkbox column.
  const allLegsActive = enteredLegs.length > 0 && enteredLegs.every((l) => l.active !== false);
  function toggleSelectAllLegs() {
    if (replayData || !enteredLegs.length) return;
    const shouldInclude = !allLegsActive;
    const enteredIds = new Set(enteredLegs.map((l) => l.id));
    setLegs((prev) => prev.map((l) => (enteredIds.has(l.id) ? { ...l, active: shouldInclude } : l)));
  }

  function enterLegNow(id) {
    if (!currentTime) return;
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, date: selectedDate, time: currentTime } : l)));
  }

  function enterAllUpcomingNow() {
    if (!currentTime) return;
    setLegs((prev) => prev.map((l) => (isLegUpcoming(l, selectedDate, currentTime) ? { ...l, date: selectedDate, time: currentTime } : l)));
  }

  // Chain-row inline position display, same pattern as StrategyBuilder.jsx —
  // which leg(s) match this exact strike/right in the currently displayed
  // expiry, plus signed net lots (buy=+qty, sell=-qty) shown as a badge.
  function legsAt(strike, right) {
    return enteredLegs.filter((l) => !l.exit && l.strike === strike && l.type === right && l.expiry === chainData?.selectedExpiry);
  }
  function netPositionAt(strike, right) {
    const matches = legsAt(strike, right);
    if (!matches.length) return 0;
    return matches.reduce((sum, l) => sum + (l.action === "buy" ? l.qty : -l.qty), 0);
  }

  // Same idea as netPositionAt, for a futures contract — keyed by expiry
  // instead of strike/right (futures have no strike).
  function netFuturePositionAt(expiry) {
    const matches = enteredLegs.filter((l) => !l.exit && l.type === "FUT" && l.expiry === expiry);
    if (!matches.length) return 0;
    return matches.reduce((sum, l) => sum + (l.action === "buy" ? l.qty : -l.qty), 0);
  }

  // Reset Workspace is the one deliberate discard-without-archiving action
  // (see the SIM_LEGS_KEY_PREFIX comment above) — it now also clears this
  // symbol's Upcoming Positions journal, not just the currently-open legs,
  // since a user reaching for "reset everything" would otherwise still find
  // old archived entries sitting there afterward. Confirmed first since,
  // unlike a date switch, nothing here gets archived — it's genuinely gone.
  function resetWorkspace() {
    if (legs.length > 0 || upcomingPositions.length > 0) {
      setResetConfirmOpen(true);
      return;
    }
    doResetWorkspace();
  }

  function doResetWorkspace() {
    setLegs([]);
    setReplayData(null);
    setChartTab("payoff");
    setUpcomingPositions([]);
    setResetConfirmOpen(false);
  }

  // The only way anything reaches the Upcoming Positions journal now (see
  // selectDate's 2026-09-13 comment) — snapshots the currently-open legs as
  // a dated read-only entry and clears them, same shape the old automatic
  // per-date-change archiving used, just explicit instead of automatic.
  function archiveCurrentPosition() {
    if (!legs.length) return;
    const archived = ++upcomingIdCounter;
    setUpcomingPositions((prev) => [
      { id: archived, date: selectedDate, legs, archivedAt: Date.now() },
      ...prev,
    ]);
    setLegs([]);
    setReplayData(null);
    setTab("upcoming");
  }

  // Removes ONE archived Upcoming Positions entry — previously the only way
  // to clear anything here was resetWorkspace() (everything, all at once);
  // this lets a specific old entry be discarded without touching the rest.
  function removeUpcomingPosition(id) {
    setUpcomingPositions((prev) => prev.filter((e) => e.id !== id));
  }

  // Drops ONE leg from an archived entry — if that was its last leg, the
  // now-empty entry is dropped too rather than leaving a blank journal row.
  function removeUpcomingLeg(entryId, legId) {
    setUpcomingPositions((prev) =>
      prev
        .map((e) => (e.id === entryId ? { ...e, legs: e.legs.filter((l) => l.id !== legId) } : e))
        .filter((e) => e.legs.length > 0),
    );
  }

  function applyPreset(presetLegs) {
    setLegs(presetLegs.map((l) => ({ active: true, date: selectedDate, time: currentTime, ...l, id: ++legIdCounter })));
    setTab("positions");
    setChartTab("payoff");
    if (mobileView === "chain") {
      setMobileView("payoff");
    }
  }

  async function runSimulation() {
    setRunning(true);
    setReplayError(null);
    setPlaying(false);
    try {
      const res = await runSimulatorReplay(symbol, {
        date: selectedDate,
        expiry: chainData.selectedExpiry,
        // Unchecked (excluded) legs stay in the workspace but don't join the
        // replay, same as they're excluded from the theoretical payoff curve.
        legs: enteredLegs.filter((l) => l.active !== false && !l.exit).map(({ strike, type, action, qty, slPercent, tgPercent, slPrice, tgPrice }) => ({
          strike,
          type,
          action,
          qty,
          slPercent,
          tgPercent,
          slPrice: slPrice ?? null,
          tgPrice: tgPrice ?? null,
        })),
        // The instant currently on screen is where every leg's `premium`
        // field actually came from (see addLeg/rollLegStrike) — telling the
        // backend to price entry at that same instant, instead of always the
        // day's opening snapshot, is what makes P&L read exactly 0 right at
        // entry and only fluctuate as playback moves forward from there.
        entryTime: currentTime,
      });
      setReplayData(res);
      alertedExitsRef.current = new Set();
      setSquareOffAlert(null);
      // Start the scrubber at the real entry instant (P&L reads 0 there),
      // not always the day's first snapshot.
      const entryIdx = res.series.findIndex((p) => p.time === res.entryTime);
      setCursor(entryIdx >= 0 ? entryIdx : 0);
      setChartTab("strategy");
    } catch (err) {
      setReplayError(err.message);
    } finally {
      setRunning(false);
    }
  }

  // Starting playback from (at or past) the last sample would otherwise
  // immediately self-stop on the interval's first tick (see the clamp
  // below) with zero visible movement — looks exactly like a broken button
  // when a user replays to the end, or jumps to EOD, then clicks Autoplay
  // again expecting it to restart from the top.
  function toggleAutoplay() {
    if (!replayData) {
      // Browse mode (no Run Simulation): step the chain forward on a timer —
      // legs stay editable and SL/TG is checked at every minute landed on.
      const times = chainData?.times || [];
      if (!times.length) return;
      setPlaying((wasPlaying) => {
        if (!wasPlaying && currentTime >= times[times.length - 1]) scrubToTime(times[0]);
        return !wasPlaying;
      });
      return;
    }
    setPlaying((wasPlaying) => {
      const startingPlayback = !wasPlaying;
      if (startingPlayback && cursor >= replayData.series.length - 1) {
        const entryIdx = replayData.series.findIndex((p) => p.time === replayData.entryTime);
        setCursor(entryIdx >= 0 ? entryIdx : 0);
      }
      return startingPlayback;
    });
  }

  // Browse-mode Autoplay: one scrub per tick, never overlapping a scrub
  // that's still loading (the ref always holds this render's closures).
  const browseStepRef = useRef(null);
  useEffect(() => {
    browseStepRef.current = () => {
      if (scrubInFlightRef.current) return;
      const times = chainData?.times || [];
      if (!times.length || !currentTime) return;
      if (currentTime >= times[times.length - 1]) {
        setPlaying(false);
        return;
      }
      const move = MOVE_OPTIONS.find((o) => o.key === moveKey) || MOVE_OPTIONS[0];
      jumpTimeBy(move.stepPerTick * 60);
    };
  });
  useEffect(() => {
    if (!playing || replayData) return;
    const every = EVERY_OPTIONS.find((o) => o.key === everyKey) || EVERY_OPTIONS[0];
    const timer = setInterval(() => browseStepRef.current?.(), every.tickMs);
    return () => clearInterval(timer);
  }, [playing, everyKey, replayData]);

  // SL/TG watch (browse mode): every time the chain lands on a new minute,
  // check each live leg's price against its SL/TG level. A hit raises a
  // notification, pauses Autoplay, and — in "Alert + Square Off" mode —
  // closes the leg at this minute's real price. "Alert Only" notifies once
  // per level. Replay mode is handled by the effect above (server-computed).
  useEffect(() => {
    if (replayData || !liveChain?.rows?.length || !currentTime) return;
    const hits = [];
    for (const leg of legs) {
      if (leg.exit || leg.active === false || isLegUpcoming(leg, selectedDate, currentTime)) continue;
      if (leg.slPrice == null && leg.tgPrice == null) continue;
      if (leg.expiry && liveChain.selectedExpiry && leg.expiry !== liveChain.selectedExpiry) continue;
      // Not on the minute the leg was entered (if entered today) — its own entry price is the reference there.
      if (leg.date === selectedDate && leg.time && currentTime <= leg.time) continue;
      const row = liveChain.rows.find((r) => r.strike === leg.strike);
      const ltp = row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : null;
      const reason = slTgCrossing(leg, ltp);
      if (!reason) continue;
      const squareOff = (leg.sltgMode || SLTG_MODES.SQUARE_OFF) === SLTG_MODES.SQUARE_OFF;
      if (!squareOff && leg.sltgAlerted?.[reason]) continue;
      hits.push({ leg, reason, ltp, squareOff });
    }
    if (!hits.length) return;
    queueMicrotask(() => {
      setPlaying(false);
      setLegs((prev) =>
        prev.map((l) => {
          const h = hits.find((x) => x.leg.id === l.id);
          if (!h) return l;
          return h.squareOff
            ? { ...l, exit: { price: h.ltp, time: currentTime, reason: h.reason, date: selectedDate } }
            : { ...l, sltgAlerted: { ...(l.sltgAlerted || {}), [h.reason]: true } };
        }),
      );
      setTradeToasts((prev) => [
        ...prev,
        ...hits.map((h) => ({
          id: ++toastIdCounter,
          reason: h.reason,
          squareOff: h.squareOff,
          action: h.leg.action,
          strike: h.leg.strike,
          type: h.leg.type,
          qty: h.leg.qty,
          expiry: h.leg.expiry,
          price: h.ltp,
          time: currentTime,
          date: selectedDate,
        })),
      ]);
    });
    // Only re-check when the minute on screen changes, not on every leg edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveChain, currentTime, replayData, selectedDate]);

  // Playback loop (Autoplay) — Move (step size) and Every (interval) vary independently.
  useEffect(() => {
    if (!playing || !replayData) return;
    const move = MOVE_OPTIONS.find((o) => o.key === moveKey) || MOVE_OPTIONS[0];
    const every = EVERY_OPTIONS.find((o) => o.key === everyKey) || EVERY_OPTIONS[0];
    const timer = setInterval(() => {
      setCursor((c) => {
        const next = c + move.stepPerTick;
        if (next >= replayData.series.length - 1) {
          setPlaying(false);
          return replayData.series.length - 1;
        }
        return next;
      });
    }, every.tickMs);
    return () => clearInterval(timer);
  }, [playing, moveKey, everyKey, replayData]);

  // Editing legs again (Reset Workspace, "Edit legs", switching symbol/date,
  // etc. — every one of the several places that clear replayData) also
  // clears any leftover square-off alert/tracking from the run that just
  // ended, rather than a stale "SL hit" banner surviving into a fresh edit.
  // Trips react-hooks/set-state-in-effect (same already-tolerated pattern as
  // the symbol-change reset effect above and elsewhere in this codebase —
  // see CLAUDE.md's Phase 8.2 note on this).
  useEffect(() => {
    if (!replayData) {
      setSquareOffAlert(null);
      alertedExitsRef.current = new Set();
    }
  }, [replayData]);

  // Square-off alert — the moment playback (autoplay OR manual scrubbing)
  // reaches a leg's real SL/TG exit instant (computed server-side, see
  // simulatorController.js's replay), pause and surface it rather than
  // letting the leg's frozen P&L just quietly sit there in the table.
  // alertedExitsRef stops this from re-firing every tick once past the
  // exit, or again if the user scrubs back and forward across it. Also
  // trips react-hooks/set-state-in-effect — same tolerated pattern noted above.
  useEffect(() => {
    if (!replayData) return;
    const point = replayData.series[cursor];
    if (!point?.time) return;
    for (const leg of replayData.legs) {
      if (!leg.exitReason || !leg.exitTime) continue;
      const key = `${leg.strike}-${leg.type}-${leg.action}`;
      if (alertedExitsRef.current.has(key)) continue;
      if (point.time >= leg.exitTime) {
        alertedExitsRef.current.add(key);
        setPlaying(false);
        setSquareOffAlert({
          reason: leg.exitReason,
          strike: leg.strike,
          type: leg.type,
          action: leg.action,
          time: leg.exitTime,
        });
        setTradeToasts((prev) => [
          ...prev,
          { id: ++toastIdCounter, reason: leg.exitReason, squareOff: true, action: leg.action, strike: leg.strike, type: leg.type, qty: leg.qty, expiry: replayData.expiry, price: leg.exitPrice, time: leg.exitTime },
        ]);
      }
    }
  }, [cursor, replayData]);

  // Keep the option-chain table in sync with the scrubbed replay cursor.
  useEffect(() => {
    if (!replayData) return;
    const point = replayData.series[cursor];
    if (!point) return;
    let cancelled = false;
    fetchSimulatorChain(symbol, {
      date: replayData.date,
      expiry: replayData.expiry,
      time: point.time,
    })
      .then((res) => {
        if (cancelled) return;
        absorbLastGood(lastGoodChainRef.current, res.rows);
        setLiveChain({ ...res, rows: carryForwardRows(res.rows, lastGoodChainRef.current) });
      })
      .catch(() => {
        /* non-fatal — the chart is the primary view */
      });
    return () => {
      cancelled = true;
    };
  }, [cursor, replayData, symbol]);

  const displayRows = useMemo(
    () => liveChain?.rows || chainData?.rows || [],
    [liveChain, chainData],
  );
  const displaySpot = liveChain?.spotPrice ?? chainData?.spotPrice;
  const displaySpotStored = liveChain?.spotStored ?? chainData?.spotStored;
  const displaySpotChange = liveChain?.spotChange ?? chainData?.spotChange;
  const displaySpotChangePct = liveChain?.spotChangePct ?? chainData?.spotChangePct;
  const displayFutPrice = liveChain?.futPrice ?? chainData?.futPrice;
  const displayFutExpiry = liveChain?.futExpiry ?? chainData?.futExpiry;
  const displayFutBasis = liveChain?.futBasis ?? chainData?.futBasis;
  const displayFutBasisPct = liveChain?.futBasisPct ?? chainData?.futBasisPct;
  const displayFutSource = liveChain?.futSource ?? chainData?.futSource;
  const displayVix = liveChain?.vix ?? chainData?.vix;
  const displayVixSource = liveChain?.vixSource ?? chainData?.vixSource;
  const displayVixChange = liveChain?.vixChange ?? chainData?.vixChange;
  const displayVixChangePct = liveChain?.vixChangePct ?? chainData?.vixChangePct;

  const baseAtmStrike = liveChain?.atmStrike ?? chainData?.atmStrike ?? null;

  const strikeGap = useMemo(() => {
    if (!displayRows?.length || displayRows.length < 2) return 50;
    return Math.abs(displayRows[1].strike - displayRows[0].strike) || 50;
  }, [displayRows]);

  // "ATM Based On" — which reference price decides which single strike is
  // flagged ATM, same idea as StrategyBuilder.jsx's effectiveAtmPrice/Strike.
  const effectiveAtmPrice = useMemo(() => {
    if (displaySpot == null) return null;
    if (atmBasis === "future") return displayFutPrice ?? displaySpot;
    if (atmBasis === "synth") {
      const atmRow = displayRows.find((r) => r.strike === baseAtmStrike);
      const synth = atmRow && atmRow.ce?.ltp != null && atmRow.pe?.ltp != null
        ? baseAtmStrike + atmRow.ce.ltp - atmRow.pe.ltp
        : null;
      return synth ?? displaySpot;
    }
    return displaySpot;
  }, [atmBasis, displaySpot, displayFutPrice, displayRows, baseAtmStrike]);

  const effectiveAtmStrike = useMemo(() => {
    if (!displayRows.length || effectiveAtmPrice == null) return baseAtmStrike;
    return displayRows.reduce(
      (best, r) => (Math.abs(r.strike - effectiveAtmPrice) < Math.abs(best.strike - effectiveAtmPrice) ? r : best),
      displayRows[0],
    ).strike;
  }, [displayRows, effectiveAtmPrice, baseAtmStrike]);

  // Index (not price-gap) position of each strike, ascending — for the "ATM
  // Distance" label (ATM+N/-N), immune to irregular strike spacing.
  const strikeIndexByValue = useMemo(() => {
    if (!displayRows.length) return new Map();
    const ascending = [...displayRows].sort((a, b) => a.strike - b.strike);
    return new Map(ascending.map((r, i) => [r.strike, i]));
  }, [displayRows]);

  // Real Exchange SPAN Margin (via server NSE SPAN calculation with local fallback)
  const span = useSpanMargin(symbol, displaySpot, activeLegs);

  const spanMarginByLegId = useMemo(() => {
    if (!span?.perLeg || !activeLegs.length) return null;
    const map = new Map();
    activeLegs.forEach((leg, i) => {
      if (span.perLeg[i] != null) map.set(leg.id, span.perLeg[i]);
    });
    return map;
  }, [span, activeLegs]);

  const getLegMargin = useCallback((leg) => {
    // computeMarginDetails' spread-matching/exposure math is option-specific
    // (strike/type pooling) — a futures leg's real margin (SPAN + exposure,
    // required on BOTH buy and sell, unlike options' buy-side-is-free rule)
    // isn't modeled here yet. Shown as "—" in the Margin column rather than
    // running option math against a leg with no strike.
    if (leg.type === "FUT") return null;
    if (leg.action === "buy") return 0;
    if (spanMarginByLegId?.has(leg.id)) return spanMarginByLegId.get(leg.id);
    const m = computeEstMargin([leg], displaySpot, symbol);
    return m || 0;
  }, [spanMarginByLegId, displaySpot, symbol]);

  // Scrolls only the chain table's own container, never the page — native
  // scrollIntoView({block:"center"}) walks up every scrollable ancestor
  // including the window, so on a tall page it was also yanking the whole
  // page down (hiding the top navbar) whenever the ATM row wasn't already
  // within the window's viewport, not just within the table.
  function scrollToAtm(behavior = "smooth") {
    const row = atmRowRef.current;
    const container = chainScrollRef.current;
    if (!row || !container || container.clientHeight === 0) return;
    // getBoundingClientRect delta, not row.offsetTop — offsetTop is relative
    // to the row's nearest POSITIONED ancestor, which isn't necessarily this
    // scroll container (e.g. a sticky thead in between can change that
    // chain), so it can silently measure from the wrong box and land the
    // "centered" scroll off-screen. Same robust approach OptionChain.jsx's
    // centerAtm already uses.
    const delta = row.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const target = container.scrollTop + delta - container.clientHeight / 2 + row.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior });
  }

  // Auto-center the chain on the SPOT/ATM row as soon as a chain loads for a
  // fresh symbol/date/expiry (page open, symbol switch, date-picker pick, or
  // expiry-tab switch) — same pattern StrategyBuilder.jsx/OptionChain.jsx
  // already use. Keyed off chainData.date (not liveChain, which also updates
  // on every scrub-time tick during playback) so scrubbing/autoplay never
  // yanks the user's scroll position mid-session.
  useEffect(() => {
    if (!chainData?.rows?.length) return;
    // On the very first page load (unlike a later symbol/date switch, where
    // the table container already has its final layout from the previous
    // chain) a fixed frame count isn't reliable — a large chain's hundreds
    // of rows can still be mid-reflow, so chainScrollRef's max-h-[82vh]
    // hasn't resolved to a real pixel height yet and/or atmRowRef hasn't
    // attached to its <tr> (isAtm depends on liveChain/chainData.atmStrike
    // being applied to the render first). Poll across frames (capped) until
    // both refs report real, non-zero layout, instead of guessing a frame
    // count that happened to work in dev but not under real load.
    let cancelled = false;
    let attempts = 0;
    const MAX_ATTEMPTS = 20;
    const tryScroll = () => {
      if (cancelled) return;
      const row = atmRowRef.current;
      const container = chainScrollRef.current;
      const ready = row && container && container.clientHeight > 0 && row.clientHeight > 0;
      if (ready || attempts >= MAX_ATTEMPTS) {
        if (ready) scrollToAtm("instant");
        return;
      }
      attempts += 1;
      raf2Ref.current = requestAnimationFrame(tryScroll);
    };
    const raf1 = requestAnimationFrame(tryScroll);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2Ref.current) cancelAnimationFrame(raf2Ref.current);
    };
  }, [chainData?.date, chainData?.selectedExpiry, symbol, chainData?.rows?.length]);
  const maxCeOi = Math.max(0, ...displayRows.map((r) => r.ce?.oi || 0));
  const maxPeOi = Math.max(0, ...displayRows.map((r) => r.pe?.oi || 0));

  // Boundary check for the -1h/-15m/-5m/-1m/+1m/+5m/+15m/+1h scrubber
  // buttons: a step is only meaningful if there's a stored snapshot further
  // in that direction than the one currently showing. Some days only have a
  // handful of stored snapshots (e.g. an EOD-only Bhavcopy row, see CLAUDE.md
  // Phase 7) — without this check those buttons look "broken" (click does
  // nothing) instead of correctly greying out at the real data boundary.
  const chainTimes = chainData?.times || [];
  const canStepEarlier = !!(chainTimes.length && currentTime && currentTime > chainTimes[0]);
  const canStepLater = !!(chainTimes.length && currentTime && currentTime < chainTimes[chainTimes.length - 1]);
  const onlySnapshotForDay = chainData && chainTimes.length <= 1;

  // Was `diff * leg.qty` — missing the lot-size multiplier entirely, so
  // every Live P&L number in the Positions table (and totalLivePnl below,
  // which sums this) came out qty-scaled instead of real-share-count-scaled
  // — off by a factor of the real lot size (e.g. 75x too small for NIFTY).
  // legMultiplier (qty * lotSize) is the same multiplier the theoretical
  // payoff curve and computeEstMargin already use — this brings Live P&L
  // in line with those instead of silently disagreeing with them.
  // leg.ltpOverride (manually typed into the Positions table's LTP input)
  // takes priority over the chain-derived value, same convention as
  // StrategyBuilder.jsx's legLivePnl — every P&L number re-derives from
  // whatever's actually shown in the LTP column.
  const legLivePnl = useCallback((leg) => {
    if (leg.exit) {
      const diff = leg.action === "buy" ? leg.exit.price - leg.premium : leg.premium - leg.exit.price;
      return diff * legMultiplier(leg);
    }
    let liveLtp;
    if (leg.type === "FUT") {
      // Only priceable while this leg's expiry still matches the currently
      // displayed front-month future — same "gap, not a guess" rule
      // Strategy Builder uses when an option's expiry falls out of the live
      // window. No price is carried over from a stale/different contract.
      liveLtp = leg.expiry === (selectedFutExpiry ?? displayFutExpiry) ? displayFutPrice : null;
    } else {
      const row = displayRows.find((r) => r.strike === leg.strike);
      liveLtp = row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : null;
    }
    const currentLtp = leg.ltpOverride ?? liveLtp;
    if (currentLtp == null) return null;
    const diff =
      leg.action === "buy"
        ? currentLtp - leg.premium
        : leg.premium - currentLtp;
    return diff * legMultiplier(leg);
  }, [displayRows, selectedFutExpiry, displayFutExpiry, displayFutPrice]);


  // The exact leg shape the replay endpoint wants (same mapping runSimulation
  // does), memoised so the auto-preview effect below only re-fires when the
  // strategy actually changes — not on every unrelated render.
  const previewLegPayload = useMemo(
    () =>
      activeLegs.map(({ strike, type, action, qty, slPercent, tgPercent, slPrice, tgPrice }) => ({
        strike,
        type,
        action,
        qty,
        slPercent: slPercent ?? null,
        tgPercent: tgPercent ?? null,
        slPrice: slPrice ?? null,
        tgPrice: tgPrice ?? null,
      })),
    [activeLegs],
  );
  const previewLegKey = JSON.stringify(previewLegPayload);

  // Auto-build the Strategy Chart from the real stored per-minute prices as
  // soon as a strategy exists and one of the strategy-chart tabs is open —
  // no "Run Simulation" click needed just to SEE the chart. Debounced so
  // rapid leg edits / scrubbing don't spam the endpoint. Skipped entirely
  // once a real replay has been run (replayData drives the chart then).
  useEffect(() => {
    const wantsChart = chartTab === "strategy" || chartTab === "combined";
    const expiry = chainData?.selectedExpiry;
    if (replayData || !wantsChart || !previewLegPayload.length || !selectedDate || !expiry) {
      setPreviewReplay(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      runSimulatorReplay(symbol, {
        date: selectedDate,
        expiry,
        legs: previewLegPayload,
        entryTime: currentTime,
      })
        .then((res) => {
          if (!cancelled) setPreviewReplay(res);
        })
        .catch(() => {
          if (!cancelled) setPreviewReplay(null);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // previewLegKey stands in for previewLegPayload (new array each render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayData, chartTab, previewLegKey, selectedDate, chainData?.selectedExpiry, symbol, currentTime]);

  // Positions toolbar:
  const orderedLegs = useMemo(() => (legsTopFirst ? enteredLegs : [...enteredLegs].reverse()), [enteredLegs, legsTopFirst]);
  const commonLots = enteredLegs.length && enteredLegs.every((l) => l.qty === enteredLegs[0].qty) ? enteredLegs[0].qty : null;
  const totalLots = enteredLegs.reduce((sum, l) => sum + l.qty, 0);
  const totalLivePnl = useMemo(() => {
    if (!enteredLegs.length) return 0;
    let sum = 0;
    for (const leg of enteredLegs) {
      if (leg.active === false) continue;
      const v = legLivePnl(leg);
      if (v == null) return null;
      sum += v;
    }
    return sum;
  }, [enteredLegs, legLivePnl]);

  // Theoretical payoff at expiry — same math/pattern as Strategy Builder,
  // just priced "as of" the historical instant being viewed instead of now.
  const {
    curve,
    breakevens,
    maxProfit,
    maxLoss,
    riskRewardRatio,
    netGreeks,
    pop,
    expectedMove,
    estMargin,
    marginDetails,
    atmIv,
    yearsRemaining,
  } = useMemo(() => {
    const empty = {
      curve: [],
      breakevens: [],
      maxProfit: null,
      maxLoss: null,
      riskRewardRatio: null,
      netGreeks: null,
      pop: null,
      expectedMove: null,
      estMargin: null,
      marginDetails: null,
      atmIv: null,
      yearsRemaining: null,
    };
    if (!activeLegs.length || !displaySpot || !chainData?.selectedExpiry)
      return empty;
    try {
      const allStrikes = activeLegs.map((l) => l.strike).filter(Boolean);
      const minStrike = allStrikes.length ? Math.min(...allStrikes) : displaySpot;
      const maxStrike = allStrikes.length ? Math.max(...allStrikes) : displaySpot;
      // Spot ± max(2.5σ to expiry, 3%), widened just enough to include
      // every leg's strike (stockmojo-style focus on the tradeable range —
      // a ±10% window flattened the curve into two straight lines).
      const ivForRange = (() => {
        const r = displayRows.find((x) => x.strike === (liveChain?.atmStrike ?? chainData.atmStrike));
        return r?.ce?.iv ?? r?.pe?.iv ?? 15;
      })();
      const yrsForRange = yearsToExpiry(evaluationExpiryOf(activeLegs) || chainData.selectedExpiry, istWallClockToUtcMs(selectedDate, currentTime)) || 1 / 365;
      const halfWidth = Math.max(displaySpot * (ivForRange / 100) * Math.sqrt(yrsForRange) * 2.5, displaySpot * 0.03);
      const minPrice = Math.min(displaySpot - halfWidth, minStrike - displaySpot * 0.01);
      const maxPrice = Math.max(displaySpot + halfWidth, maxStrike + displaySpot * 0.01);

      let curveData =
        computePayoffCurve(activeLegs, {
          minPrice,
          maxPrice,
          steps: 150,
        }) || [];
      const breakEvs = computeBreakevens(curveData) || [];
      const { maxProfit: mxProf, maxLoss: mxLoss } = computeMaxProfitLoss(
        activeLegs,
        curveData,
      );
      const rrRatio = computeRiskRewardRatio(mxProf, mxLoss);
      const netGrks = computeNetGreeks(activeLegs);

      const asOfMs = istWallClockToUtcMs(selectedDate, currentTime);
      const evaluationExpiry = evaluationExpiryOf(activeLegs) || chainData.selectedExpiry;
      const yearsRemaining = yearsToExpiry(evaluationExpiry, asOfMs);
      const atmRow = displayRows.find(
        (r) => r.strike === (liveChain?.atmStrike ?? chainData.atmStrike),
      );
      const atmIv = atmRow?.ce?.iv ?? atmRow?.pe?.iv ?? null;

      curveData = atmIv
        ? addMarkToMarketCurve(curveData, activeLegs, yearsRemaining, asOfMs)
        : curveData;
      const expMv = atmIv
        ? computeExpectedMove(displaySpot, atmIv, yearsRemaining)
        : null;
      const popVal = atmIv
        ? computePOP(curveData, displaySpot, atmIv, yearsRemaining)
        : null;
      const marginDet = computeMarginDetails(activeLegs, displaySpot, symbol);
      // Use the real NSE SPAN quote whenever the backend returned one — not
      // only when marginDet.isHedged (a buy+sell pair matched locally). That
      // extra condition meant a naked/unhedged short (no offsetting buy leg)
      // never got the real SPAN number and silently fell back to the local
      // ~% notional estimate instead, even though `span` had a valid quote
      // for it — reported 2026-12-12 ("buy-only margin theek hai, sell add
      // karte hi galat ho jaata hai"). StrategyBuilder.jsx's equivalent code
      // never had this extra check — matching it here.
      if (span && span.margin != null) {
        const debit = Math.max(0, -(marginDet.netPremium || 0));
        marginDet.estMargin = span.margin;
        marginDet.fundsRequired = Math.round((span.margin + debit) * 100) / 100;
        marginDet.marginBenefit = Math.max(0, Math.round((span.standaloneMargin - span.margin) * 100) / 100);
      }
      const marginVal = marginDet.fundsRequired || marginDet.estMargin || 0;

      return {
        curve: curveData,
        breakevens: breakEvs,
        maxProfit: mxProf,
        maxLoss: mxLoss,
        riskRewardRatio: rrRatio,
        netGreeks: netGrks,
        pop: popVal,
        expectedMove: expMv,
        estMargin: marginVal,
        marginDetails: marginDet,
        atmIv,
        yearsRemaining,
      };
    } catch (err) {
      console.error(err);
      return empty;
    }
  }, [
    activeLegs,
    displaySpot,
    displayRows,
    chainData,
    selectedDate,
    currentTime,
    liveChain,
    symbol,
    span,
  ]);

  // "Strategy P&L" must always track the position's real P&L — never the
  // Black-Scholes mark-to-market curve estimate. Once a replay has been run,
  // the backend's replay series already carries the exact real total P&L
  // (SL/TG-aware, from actual stored option prices) for the scrubbed minute.
  // Before any replay exists (still editing legs), fall back to totalLivePnl
  // — the same real LTP-diff-based P&L the Positions table's "Total P&L"
  // shows — not the theoretical curve.
  const strategyPnl = replayData
    ? (replayData.series[cursor]?.pnl ?? null)
    : totalLivePnl;

  const daysToExpiry = chainData?.selectedExpiry ? Math.max(1, daysUntilExpiry(chainData.selectedExpiry)) : 30;

  const whatIfResult = useMemo(() => {
    if (!payoffSettingsOpen || !activeLegs.length || !displaySpot || !currentTime || !selectedDate) return null;
    const evaluationExpiry = evaluationExpiryOf(activeLegs) || chainData?.selectedExpiry;
    const simSpot = displaySpot * (1 + whatIfSpotPct / 100);
    // This is a HISTORICAL replay — "now" (wall-clock time) has no meaning
    // here, so there's no fallback to today's date; without a real
    // selectedDate/currentTime the simulation simply can't run (returns
    // null above) rather than silently basing it on the wrong clock. Also
    // avoids calling the impure `Date.now()` during render.
    const baseMs = new Date(`${selectedDate}T${currentTime}:00+05:30`).getTime();
    const simMs = baseMs + whatIfDaysForward * 24 * 60 * 60 * 1000;

    let pnl = 0;
    for (const leg of activeLegs) {
      const t = Math.max(
        yearsToExpiry(leg.expiry || evaluationExpiry, simMs),
        1 / (365 * 24 * 4)
      );
      let theoPrice;
      const legIv = leg.iv ?? atmIv;
      if (legIv != null) {
        const vol = Math.max(0.01, (legIv + whatIfIvShift) / 100);
        theoPrice = bsPrice({ spot: simSpot, strike: leg.strike, t, vol, right: leg.type });
      } else {
        theoPrice = Math.max(0, leg.type === "CE" ? simSpot - leg.strike : leg.strike - simSpot);
      }
      pnl += (leg.action === "buy" ? theoPrice - leg.premium : leg.premium - theoPrice) * legMultiplier(leg);
    }
    return { simSpot, pnl };
  }, [payoffSettingsOpen, activeLegs, displaySpot, whatIfSpotPct, whatIfDaysForward, whatIfIvShift, selectedDate, currentTime, chainData?.selectedExpiry, atmIv]);



  // Shared between the standalone "Strategy Chart" tab and the top half of
  // "Strategy Chart + NIFTY Chart" — gates on "no positions yet" here (a
  // page-level concept); StrategyChart itself handles "not replayed yet" /
  // "no data" once positions do exist.
  function renderStrategyChart(height = 280) {
    if (!legs.length) {
      return (
        <div className="py-16 text-center text-xs text-gray-400">
          <div className="mb-2 text-3xl">📈</div>
          Add positions to view the strategy chart.
        </div>
      );
    }
    // Once a real replay has run it drives the chart (scrubbable); until then
    // the auto-preview does, so the chart reflects the strategy immediately.
    const chartData = replayData || previewReplay;
    if (!chartData) {
      return (
        <div className="py-16 text-center text-xs text-gray-400">
          <div className="mb-2 text-3xl">📈</div>
          {previewLoading
            ? "Building the strategy chart from real prices…"
            : "Preparing the strategy chart…"}
        </div>
      );
    }
    return (
      <StrategyChart
        ref={strategyChartRef}
        replayData={chartData}
        date={chartData.date || selectedDate}
        currentTime={currentTime}
        height={height}
        preview={!replayData}
      />
    );
  }

  return (
    <div
      className={hideChrome ? "w-full" : "bg-gray-50/60 dark:bg-[#070a11] w-full min-h-screen text-gray-900 dark:text-gray-100 transition-colors duration-200"}
    >
      <div className={hideChrome ? "w-full" : "w-full px-2 sm:px-4 pt-1"}>
        <div className="w-full shrink-0 flex flex-col relative z-40">
          <div className="py-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {hideChrome ? (
                <div className="px-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
                  Historical replay · <span className="font-bold text-gray-900 dark:text-white">{symbol}</span>
                </div>
              ) : (
              <div className="relative">
                {/* Unified Symbol Pill Container — same layout as StrategyBuilder.jsx's
                    symbol switcher (lot badge + name + grouped chevrons). */}
                <div className="flex items-center h-8 rounded-[5px] border border-gray-300 dark:border-white/10 bg-white dark:bg-surface px-1.5 shadow-xs">
                  <span className="w-5 h-5 rounded-full bg-gray-800 text-white flex items-center justify-center text-micro font-bold mr-1.5 shadow-xs shrink-0">
                    {knownLotSize}
                  </span>
                  <button
                    onClick={() => {
                      setPickerOpen((v) => {
                        const opening = !v;
                        if (opening) {
                          // Open on whichever tab the currently selected symbol actually
                          // belongs to — see StrategyBuilder.jsx's identical fix.
                          if (MCX_SYMBOLS.includes(symbol)) setExpandedCategory("mcx");
                          else if (symbolList.stocks.includes(symbol)) setExpandedCategory("stocks");
                          else setExpandedCategory("index");
                        }
                        return opening;
                      });
                    }}
                    className="font-bold text-xs text-gray-900 dark:text-white flex items-center gap-1.5 cursor-pointer pr-1 transition hover:text-blue-600"
                  >
                    <SymbolLogo symbol={symbol} size="xs" />
                    <span>{symbol}</span>
                    <FiChevronDown size={11} className="text-gray-400" />
                  </button>
                  <div className="flex items-center border-l border-gray-200 dark:border-white/10 ml-0.5 pl-0.5">
                    <button
                      onClick={() => cycleSymbol(-1)}
                      disabled={favorites.length < 2}
                      className="h-6 w-4 flex items-center justify-center rounded-[5px] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-20 transition cursor-pointer"
                      aria-label="Previous favorite symbol"
                    >
                      <FiChevronLeft size={13} />
                    </button>
                    <button
                      onClick={() => cycleSymbol(1)}
                      disabled={favorites.length < 2}
                      className="h-6 w-4 flex items-center justify-center rounded-[5px] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-20 transition cursor-pointer"
                      aria-label="Next favorite symbol"
                    >
                      <FiChevronRight size={13} />
                    </button>
                  </div>
                </div>
                {pickerOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setPickerOpen(false)} />
                    <div className="absolute left-0 top-full z-50 mt-1.5 w-96 max-h-96 overflow-y-auto rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface shadow-2xl text-xs">
                      <div className="sticky top-0 z-20 border-b border-gray-100 dark:border-white/10 bg-surface p-2">
                        <input
                          autoFocus
                          value={pickerQuery}
                          onChange={(e) => setPickerQuery(e.target.value)}
                          placeholder="Search symbol…"
                          className="w-full rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface-muted px-2.5 py-1 text-xs text-gray-900 dark:text-white outline-none focus:border-emerald-500"
                        />
                      </div>
                      {pickerQuery ? (
                        <>
                          {filteredIndices.length > 0 && (
                            <SymbolCategoryGroup icon={FiTrendingUp} label="Index">
                              {filteredIndices.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                            </SymbolCategoryGroup>
                          )}
                          {filteredMcx.length > 0 && (
                            <SymbolCategoryGroup icon={FiDroplet} label="MCX">
                              {filteredMcx.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                            </SymbolCategoryGroup>
                          )}
                          {filteredStocks.length > 0 && (
                            <SymbolCategoryGroup icon={FiBriefcase} label="Stocks">
                              {filteredStocks.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                            </SymbolCategoryGroup>
                          )}
                          {!filteredIndices.length && !filteredMcx.length && !filteredStocks.length && (
                            <div className="px-3 py-6 text-center text-gray-400">No matches</div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="sticky top-[41px] z-10 flex border-b border-gray-100 dark:border-white/10 bg-surface">
                            <SymbolTab icon={FiTrendingUp} label="Index" count={symbolList.indices.length} active={expandedCategory === "index"} onClick={() => toggleCategory("index")} />
                            <SymbolTab icon={FiDroplet} label="MCX" count={(symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).length} active={expandedCategory === "mcx"} onClick={() => toggleCategory("mcx")} />
                            <SymbolTab icon={FiBriefcase} label="Stocks" count={symbolList.stocks.length} active={expandedCategory === "stocks"} onClick={() => toggleCategory("stocks")} />
                          </div>
                          <div className="py-1">
                            {expandedCategory === "index" &&
                              filteredIndices.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                            {expandedCategory === "mcx" &&
                              filteredMcx.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                            {expandedCategory === "stocks" &&
                              filteredStocks.map((s) => (
                                <SymbolOption key={s} sym={s} active={s === symbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                              ))}
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={toggleAutoplay}
                  disabled={!replayData && !(chainData?.times?.length > 1)}
                  className={`rounded-[5px] px-2.5 py-1 text-xs font-bold transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                    playing
                      ? "bg-gradient-to-r from-emerald-600 to-emerald-700 text-white shadow-sm shadow-emerald-600/20"
                      : "border border-blue-500 dark:border-blue-400 bg-white dark:bg-surface-muted text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                  }`}
                >
                  {playing ? "❚❚ Pause" : "▶ Autoplay"}
                </button>

                <div className="relative">
                  <button
                    onClick={() => setSpeedOpen((v) => !v)}
                    disabled={!replayData}
                    className="rounded-[5px] border border-gray-200 dark:border-white/10 px-2.5 py-1 text-xs font-semibold bg-gray-50/80 dark:bg-surface-muted text-gray-700 dark:text-gray-300 outline-none disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer"
                  >
                    {MOVE_OPTIONS.find((o) => o.key === moveKey)?.label} / {EVERY_OPTIONS.find((o) => o.key === everyKey)?.label}
                  </button>

                  {speedOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setSpeedOpen(false)} />
                      <div className="absolute right-0 z-50 mt-1.5 w-56 rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface p-3 shadow-2xl text-xs">
                        <div className="mb-2.5">
                          <div className="mb-1 font-bold text-gray-700 dark:text-gray-300">Move Step</div>
                          <div className="flex flex-col gap-1">
                            {MOVE_OPTIONS.map((o) => (
                              <label key={o.key} className="flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer hover:text-emerald-600">
                                <input type="radio" name="move" checked={moveKey === o.key} onChange={() => setMoveKey(o.key)} className="text-emerald-600" />
                                {o.label}
                              </label>
                            ))}
                            <label className="flex items-center gap-2 text-gray-400 cursor-not-allowed" title="Replay is scoped to one historical day — a 1-day step has nowhere to land">
                              <input type="radio" disabled />
                              1 day
                            </label>
                          </div>
                        </div>
                        <div>
                          <div className="mb-1 font-bold text-gray-700 dark:text-gray-300">Tick Interval</div>
                          <div className="flex flex-col gap-1">
                            {EVERY_OPTIONS.map((o) => (
                              <label key={o.key} className="flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer hover:text-emerald-600">
                                <input type="radio" name="every" checked={everyKey === o.key} onChange={() => setEveryKey(o.key)} className="text-emerald-600" />
                                {o.label}
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {legs.length > 0 && (
                  <div className="flex items-center gap-1.5 ml-1 border-l border-gray-200 dark:border-white/10 pl-1.5">
                    {!replayData ? (
                      <button
                        onClick={runSimulation}
                        disabled={running || !activeLegs.length}
                        title={!activeLegs.length ? "Check at least one position in the Positions table first" : undefined}
                        className="rounded-[5px] bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer"
                      >
                        {running ? "Running…" : "▶ Run Replay"}
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          setReplayData(null);
                          setChartTab("payoff");
                        }}
                        className="rounded-[5px] border border-gray-200 dark:border-white/10 px-2.5 py-1 text-xs font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-surface hover:bg-gray-50 dark:hover:bg-white/5 shadow-xs transition cursor-pointer"
                      >
                        ← Edit legs
                      </button>
                    )}
                    <button
                      onClick={() => setSavedOpen(true)}
                      className="rounded-[5px] border border-gray-200 dark:border-white/10 px-2 py-1 text-xs font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-surface hover:bg-gray-50 dark:hover:bg-white/5 shadow-xs transition cursor-pointer flex items-center gap-1"
                    >
                      <FiFolder size={12} className="text-gray-400" />
                      <span>Saved</span>
                    </button>
                    <button
                      onClick={resetWorkspace}
                      className="rounded-[5px] border border-rose-200 dark:border-rose-900/40 bg-rose-50 text-rose-600 dark:bg-rose-950/30 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 px-2 py-1 text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-1"
                      title="Reset workspace"
                    >
                      <FiTrash2 size={12} />
                      <span>Reset</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Date/time scrubber — one continuous bar with a thin divider
                line between every segment (stockmojo-style), at every
                breakpoint. Narrow screens scroll horizontally instead of
                wrapping into a grid of separate boxed buttons. */}
            <div className="mt-1 flex w-full items-stretch gap-0 overflow-x-auto scrollbar-none text-xs rounded-[5px] border border-gray-200 dark:border-white/10 divide-x divide-gray-200 dark:divide-white/10 bg-white dark:bg-surface-muted sm:flex-wrap sm:overflow-visible">
              <button
                onClick={() => jumpDate(-1)}
                disabled={!dates.length}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                -1d
              </button>
              <button
                onClick={jumpToStart}
                disabled={!chainData}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                SOD
              </button>
              <button
                onClick={() => jumpTimeBy(-3600)}
                disabled={!chainData || !canStepEarlier}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing earlier to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                -1h
              </button>
              <button
                onClick={() => jumpTimeBy(-900)}
                disabled={!chainData || !canStepEarlier}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing earlier to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                -15m
              </button>
              <button
                onClick={() => jumpTimeBy(-300)}
                disabled={!chainData || !canStepEarlier}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing earlier to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                -5m
              </button>
              <button
                onClick={() => jumpTimeBy(-60)}
                disabled={!chainData || !canStepEarlier}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing earlier to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                -1m
              </button>

              <div className="relative shrink-0 min-w-[220px] sm:flex-[3]">
                <button
                  onClick={() => (calendarOpen ? setCalendarOpen(false) : openCalendar())}
                  disabled={!dates.length}
                  className="flex w-full items-center justify-center gap-2 h-9 bg-emerald-50/50 dark:bg-emerald-950/20 px-3 py-1 text-xs font-bold whitespace-nowrap text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-40 transition cursor-pointer"
                >
                  <SlCalender className="text-emerald-600 dark:text-emerald-400" />
                  <span>{formatDateTimeLabel(selectedDate, currentTime)}</span>
                  {selectedDate && dayExpirySet.has(selectedDate) && (
                    <span
                      className="rounded-full bg-emerald-500 px-1.5 py-0.2 text-micro font-extrabold text-white"
                      title="This is an expiry day"
                    >
                      EXPIRY
                    </span>
                  )}
                </button>

                {calendarOpen && calendarYm && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setCalendarOpen(false)} />
                    <div className="absolute left-0 z-50 mt-1.5 flex w-[calc(100vw-2rem)] max-w-[440px] flex-col overflow-hidden rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface shadow-2xl sm:w-[440px] sm:flex-row">
                      {/* Month calendar */}
                      <div className="flex-1 border-b border-gray-100 dark:border-white/10 p-3.5 sm:border-b-0 sm:border-r">
                        <div className="mb-2.5 flex items-center justify-between">
                          <div className="flex items-center gap-1">
                            <button onClick={() => shiftCalendarYear(-1)} className="rounded-[5px] p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-700 dark:hover:text-gray-200" aria-label="Previous year"><FiChevronsLeft size={14} /></button>
                            <button onClick={() => shiftCalendarMonth(-1)} className="rounded-[5px] p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-700 dark:hover:text-gray-200" aria-label="Previous month"><FiChevronLeft size={14} /></button>
                          </div>
                          <div className="text-sm font-bold text-gray-800 dark:text-gray-100">{MONTHS_SHORT[calendarYm.m - 1]} {calendarYm.y}</div>
                          <div className="flex items-center gap-1">
                            <button onClick={() => shiftCalendarMonth(1)} className="rounded-[5px] p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-700 dark:hover:text-gray-200" aria-label="Next month"><FiChevronRight size={14} /></button>
                            <button onClick={() => shiftCalendarYear(1)} className="rounded-[5px] p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-700 dark:hover:text-gray-200" aria-label="Next year"><FiChevronsRight size={14} /></button>
                          </div>
                        </div>
                        <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-micro font-semibold text-gray-400 dark:text-gray-400">
                          {WEEKDAYS.map((w, idx) => (
                            <div key={w} className={idx === 0 || idx === 6 ? "text-rose-500/80 dark:text-rose-400/80 font-bold" : ""}>
                              {w[0]}{w[1]}
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {calendarDays.map((cell, i) => {
                            const dateStr = ymdToStr(cell.y, cell.m, cell.day);
                            const isWeekend = cell.inMonth && (new Date(Date.UTC(cell.y, cell.m - 1, cell.day)).getUTCDay() === 0 || new Date(Date.UTC(cell.y, cell.m - 1, cell.day)).getUTCDay() === 6);
                            const available = cell.inMonth && availableDateSet.has(dateStr);
                            const status = dateStatus[dateStr];
                            const optionOnly = status?.hasOptions && !status?.hasOhlcv;
                            const missingOhlcv = optionOnly;
                            const ohlcvOnly = !available && status?.hasOhlcv && !status?.hasOptions;
                            const isExpiry = available && dayExpirySet.has(dateStr);
                            const holidayName =
                              cell.inMonth && isWeekdayDate(cell.y, cell.m, cell.day) ? holidayNames[dateStr] || null : null;
                            const isHoliday = Boolean(holidayName) && !available;
                            const isMissingData =
                              cell.inMonth && !available && !isWeekend && !isHoliday && !ohlcvOnly && dateStr <= TODAY_IST;
                            const isSparse = available && sparseDateSet.has(dateStr);
                            const isPending = dateStr === pendingDate;
                            return (
                              <button
                                key={i}
                                disabled={!available}
                                onClick={() => pickCalendarDay(dateStr)}
                                title={
                                  isWeekend
                                    ? "Weekend — Market Closed"
                                    : isHoliday
                                      ? undefined // shown instantly via the custom tooltip below instead — the native `title` tooltip has a ~1-1.5s browser-imposed delay
                                      : isSparse
                                        ? "Only one stored option snapshot — no minute-level scrubbing on this day"
                                        : ohlcvOnly
                                          ? "OHLCV minute data exists, but option-chain minute data is missing"
                                          : missingOhlcv
                                            ? "Option-chain minute data exists, but OHLCV minute data is missing"
                                            : isMissingData
                                              ? "No stored historical data for this date yet"
                                              : undefined
                                }
                                className={`group relative rounded-[5px] py-1.5 text-[0.75rem] font-bold transition ${
                                  !cell.inMonth
                                    ? "text-gray-300 dark:text-gray-700 cursor-default"
                                    : isPending
                                      ? `bg-emerald-600 text-white ${isExpiry ? "ring-2 ring-emerald-400 ring-offset-1" : ""}`
                                      : isExpiry
                                        ? "bg-emerald-500 text-white hover:bg-emerald-600 ring-1 ring-emerald-400/60 shadow-2xs"
                                        : isHoliday
                                          ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 cursor-not-allowed"
                                          : isWeekend
                                            ? "text-rose-600 dark:text-rose-400 cursor-not-allowed hover:bg-gray-50 dark:hover:bg-white/5"
                                            : available
                                              ? missingOhlcv
                                                ? "bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 hover:bg-amber-200"
                                                : "text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5"
                                              : optionOnly
                                                ? "bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-400 cursor-not-allowed"
                                                : ohlcvOnly
                                                  ? "bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 cursor-not-allowed"
                                                  : "text-gray-300 dark:text-gray-700 cursor-not-allowed"
                                }`}
                              >
                                {cell.day}
                                {isHoliday && (
                                  <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-[5px] bg-gray-900 px-2 py-1 text-micro font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 dark:bg-gray-700">
                                    {holidayName || "Exchange Holiday"}
                                    <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-gray-900 dark:border-t-gray-700" />
                                  </span>
                                )}
                                {isExpiry && !isPending && (
                                  <span className="absolute -top-1 -right-0.5 rounded-[5px] px-0.5 text-micro font-extrabold uppercase text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950 border border-emerald-300 dark:border-emerald-800 leading-none shadow-2xs">
                                    EXP
                                  </span>
                                )}
                                {isSparse && !isPending && !isExpiry && !isWeekend && (
                                  <span className="absolute top-0 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
                                )}
                                {missingOhlcv && !isPending && <span className="absolute bottom-0 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-orange-500" />}
                                {ohlcvOnly && <span className="absolute bottom-0 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-sky-500" />}
                              </button>
                            );
                          })}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-3 text-micro text-gray-500 dark:text-gray-400">
                          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Expiry (EXP)</span>
                          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-500" /> Weekend (red text)</span>
                          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> Holiday (hover for festival)</span>
                          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> EOD Only</span>
                          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-gray-300 dark:bg-gray-600" /> No Data</span>
                        </div>
                      </div>

                      {/* Hour / minute picker */}
                      <div className="flex w-full shrink-0 flex-col sm:w-[130px]">
                        <div className="flex h-56 divide-x divide-gray-100 dark:divide-white/10 overflow-hidden sm:h-72">
                          <div ref={hourListRef} className="flex-1 overflow-y-auto py-1 text-center">
                            {pendingHours.map((h) => (
                              <button
                                key={h}
                                ref={(el) => { if (h === pendingHour) activeHourBtnRef.current = el; }}
                                onClick={() => pickHour(h)}
                                className={`w-full py-1.5 text-xs font-bold ${
                                  h === pendingHour ? "bg-emerald-600 text-white" : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
                                }`}
                              >
                                {h}
                              </button>
                            ))}
                          </div>
                          <div ref={minuteListRef} className="flex-1 overflow-y-auto py-1 text-center">
                            {ALL_MINUTES.map((min) => (
                              <button
                                key={min}
                                ref={(el) => { if (min === pendingMinute) activeMinuteBtnRef.current = el; }}
                                onClick={() => pickMinute(min)}
                                className={`w-full py-1.5 text-xs font-bold ${
                                  min === pendingMinute ? "bg-emerald-600 text-white" : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
                                }`}
                              >
                                {min}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="border-t border-gray-100 dark:border-white/10 p-2.5">
                          <button
                            onClick={confirmCalendarSelection}
                            disabled={!pendingDate}
                            className="w-full rounded-[5px] bg-gradient-to-r from-emerald-600 to-emerald-700 py-2 text-xs font-bold text-white hover:from-emerald-500 hover:to-emerald-600 disabled:opacity-40 shadow-sm transition"
                          >
                            Confirm
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <button
                onClick={() => jumpTimeBy(60)}
                disabled={!chainData || !canStepLater}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing later to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                +1m
              </button>
              <button
                onClick={() => jumpTimeBy(300)}
                disabled={!chainData || !canStepLater}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing later to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                +5m
              </button>
              <button
                onClick={() => jumpTimeBy(900)}
                disabled={!chainData || !canStepLater}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing later to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                +15m
              </button>
              <button
                onClick={() => jumpTimeBy(3600)}
                disabled={!chainData || !canStepLater}
                title={onlySnapshotForDay ? "Only one stored snapshot for this day — nothing later to step to" : undefined}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                +1h
              </button>
              <button
                onClick={jumpToEnd}
                disabled={!chainData}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                EOD
              </button>
              <button
                onClick={() => jumpDate(1)}
                disabled={!dates.length}
                className="shrink-0 min-w-[44px] sm:flex-1 h-9 bg-transparent px-2.5 py-0.5 text-center font-bold whitespace-nowrap text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-40 transition cursor-pointer"
              >
                +1d
              </button>
            </div>

            {!dates.length && !datesLoaded && (
              <div className="mt-2.5 text-label font-medium text-gray-400">
                Loading available dates…
              </div>
            )}
            {!dates.length && datesLoaded && !chainError && (
              <div className="mt-2.5 text-label font-medium text-amber-600 dark:text-amber-400">
                No stored option data for {symbol} yet — try a different symbol or date.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile View Segmented Controller (< lg) */}
      <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-1 mt-2 mb-1 scrollbar-none px-2 sm:px-4">
        {[
          ["all", FiLayout, "All View"],
          ["chain", FiLink, "Option Chain"],
          ["payoff", FiTrendingUp, "Payoff & Stats"],
          ["positions", FiList, `Positions (${legs.length})`],
          ["upcoming", FiClock, `Upcoming (${upcomingLegs.length + upcomingPositions.length})`],
        ].map(([key, Icon, label]) => (
          <button
            key={key}
            onClick={() => {
              setMobileView(key);
              if (key === "positions") setTab("positions");
              if (key === "payoff") setChartTab("payoff");
              if (key === "upcoming") setTab("upcoming");
            }}
            className={`shrink-0 flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-bold transition-all cursor-pointer ${
              mobileView === key
                ? "bg-emerald-600 text-white shadow-xs"
                : "bg-white dark:bg-surface border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"
            }`}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      <div className="w-full flex flex-col gap-2.5 px-2 sm:px-4 pt-1 min-h-screen lg:flex-row lg:items-start">
        {/* Left Column: Option Chain Window */}
        <div className={`w-full lg:w-[480px] xl:w-[530px] 2xl:w-[560px] shrink-0 flex flex-col ${mobileView !== "all" && mobileView !== "chain" ? "hidden lg:flex" : ""}`}>
          {chainData && (
            <div className="mb-2 rounded-[5px] border border-gray-200 dark:border-white/10 bg-white dark:bg-surface p-2 sm:p-2.5 shadow-xs">
              {/* Row 1: StockMojo Market Indicators */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <div className="flex items-center h-7 flex-nowrap overflow-x-auto scrollbar-none divide-x divide-gray-300 dark:divide-white/15">
                  {/* SPOT */}
                  <div
                    className="flex items-center gap-1 pr-3 shrink-0"
                    title={`Spot underlying price (Change from day open: ${displaySpotChange != null ? (displaySpotChange >= 0 ? "+" : "") + displaySpotChange.toFixed(2) : "0"})`}
                  >
                    <span className="font-bold text-gray-700 dark:text-gray-300">SPOT:</span>
                    <span className="font-mono text-xs font-bold tabular-nums text-gray-900 dark:text-gray-100">
                      {formatPrice(displaySpot ?? displaySpotStored)}
                    </span>
                    {displaySpotChangePct != null && (
                      <span
                        className={`font-mono text-micro tabular-nums font-semibold ${
                          displaySpotChangePct >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                        title={`Spot % change from day open (${displaySpotChange >= 0 ? "+" : ""}${displaySpotChange.toFixed(2)})`}
                      >
                        ({displaySpotChangePct >= 0 ? "+" : ""}{displaySpotChangePct.toFixed(2)}%)
                      </span>
                    )}
                  </div>

                  {/* INDIA VIX */}
                  <div
                    className="flex items-center gap-1 px-3 shrink-0"
                    title={displayVix != null ? `India VIX (${displayVixSource === "implied" ? "ATM Implied Volatility" : "Real Historical Close"}${displayVixChange != null ? ` | Change from open: ${displayVixChange >= 0 ? "+" : ""}${displayVixChange.toFixed(2)}` : ""})` : "No stored India VIX"}
                  >
                    <span className="font-bold text-gray-700 dark:text-gray-300">VIX:</span>
                    <span className={`font-mono text-xs font-bold tabular-nums ${displayVix != null ? "text-gray-900 dark:text-gray-100" : "text-gray-400"}`}>
                      {displayVix != null ? formatPrice(displayVix) : "—"}
                    </span>
                    {displayVixChangePct != null && displayVix != null && (
                      <span
                        className={`font-mono text-micro tabular-nums font-semibold ${
                          displayVixChangePct >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                        title={`VIX % change from day open (${displayVixChange >= 0 ? "+" : ""}${displayVixChange.toFixed(2)})`}
                      >
                        ({displayVixChangePct >= 0 ? "+" : ""}{displayVixChangePct.toFixed(2)}%)
                      </span>
                    )}
                    {displayVixSource === "implied" && (
                      <span className="text-micro font-bold text-amber-600 dark:text-amber-400" title="Computed from ATM option chain Implied Volatility">IV</span>
                    )}
                  </div>

                  {/* FUT & BASIS — click to see every stored future contract
                      for this instant (Expiry | LTP | OI), not just the
                      nearest one, same idea as Strategy Builder's live
                      FUT picker. */}
                  <div className="relative px-3 shrink-0">
                    <button
                      ref={futButtonRef}
                      type="button"
                      onClick={openFutDropdown}
                      className="flex h-full items-center gap-1 cursor-pointer hover:opacity-80 transition"
                      title={displayFutExpiry ? `Front-month future, expiry ${formatExpiryShort(displayFutExpiry)} (${displayFutSource === "parity" ? "Synthetic Parity Forward" : "Historical Database"})` : "No futures data"}
                    >
                      <span className="font-bold text-gray-700 dark:text-gray-300">
                        FUT{(selectedFutExpiry ?? displayFutExpiry) ? ` (${formatExpiryShort(selectedFutExpiry ?? displayFutExpiry)})` : ""}:
                      </span>
                      <span className={`font-mono text-xs font-bold tabular-nums ${displayFutPrice != null ? "text-gray-900 dark:text-gray-100" : "text-gray-400"}`}>
                        {(() => {
                          const picked = futList.find((f) => f.expiry === selectedFutExpiry);
                          const shown = picked ? picked.ltp : displayFutPrice;
                          return shown != null ? formatPrice(shown) : "—";
                        })()}
                      </span>
                      <FiChevronDown
                        size={14}
                        className={`shrink-0 text-gray-500 dark:text-gray-400 transition-transform ${futDropdownOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {futDropdownOpen && futDropdownPos && createPortal(
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => { setFutDropdownOpen(false); setFutDropdownPos(null); }} />
                        <div
                          className="fixed z-50 w-96 rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface shadow-2xl text-xs overflow-hidden"
                          style={{ top: futDropdownPos.top, left: futDropdownPos.left }}
                        >
                          <table className="w-full border-collapse">
                            <thead>
                              <tr className="bg-gray-50 dark:bg-surface-muted text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-white/10">
                                <th className="px-3 py-2 text-left font-bold"></th>
                                <th className="px-3 py-2 text-left font-bold">Expiry</th>
                                <th className="px-3 py-2 text-right font-bold">LTP</th>
                                <th className="px-3 py-2 text-right font-bold">Lots</th>
                                <th className="px-3 py-2 text-center font-bold">Trade</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-white/5">
                              {futListLoading ? (
                                <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-400">Loading…</td></tr>
                              ) : futList.length === 0 ? (
                                <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-400">No stored futures for this instant</td></tr>
                              ) : (
                                futList.map((f) => {
                                  const isSelected = (selectedFutExpiry ?? displayFutExpiry) === f.expiry;
                                  const net = netFuturePositionAt(f.expiry);
                                  return (
                                    <tr
                                      key={f.expiry}
                                      onClick={() => setSelectedFutExpiry(f.expiry)}
                                      className="cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5"
                                    >
                                      <td className="px-3 py-2">
                                        <span
                                          className={`inline-block h-3.5 w-3.5 rounded-full border-2 ${
                                            isSelected ? "border-blue-600 dark:border-blue-400 bg-blue-600 dark:bg-blue-400" : "border-gray-300 dark:border-gray-600"
                                          }`}
                                        />
                                      </td>
                                      <td className={`px-3 py-2 font-semibold ${isSelected ? "text-blue-700 dark:text-blue-400" : "text-gray-800 dark:text-gray-200"}`}>
                                        {formatExpiryShort(f.expiry)}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-gray-900 dark:text-gray-100">
                                        {f.ltp != null ? formatPrice(f.ltp) : "—"}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-gray-500 dark:text-gray-400">
                                        {formatOiCompact(f.oi)}
                                      </td>
                                      <td className="px-3 py-2 text-center">
                                        <div className="flex items-center justify-center gap-1">
                                          {net !== 0 && (
                                            <span className={`rounded-full border bg-white dark:bg-surface-muted px-1 text-micro font-bold leading-tight ${net > 0 ? "border-emerald-500 text-emerald-600" : "border-rose-500 text-rose-600"}`}>
                                              {net > 0 ? `+${net}` : net}
                                            </span>
                                          )}
                                          <button
                                            onClick={(e) => { e.stopPropagation(); addFutureLeg(f, "buy"); }}
                                            disabled={!!replayData || f.ltp == null}
                                            className="rounded-[5px] border border-emerald-600 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white px-1.5 py-0.5 text-micro font-extrabold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                          >
                                            B
                                          </button>
                                          <button
                                            onClick={(e) => { e.stopPropagation(); addFutureLeg(f, "sell"); }}
                                            disabled={!!replayData || f.ltp == null}
                                            className="rounded-[5px] border border-rose-600 dark:border-rose-500 text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white px-1.5 py-0.5 text-micro font-extrabold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                          >
                                            S
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>,
                      document.body
                    )}
                  </div>
                </div>
              </div>

              <hr className="my-2 border-gray-100 dark:border-white/10" />

              {/* Row 2: Expiry Tabs & Settings */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1 overflow-x-auto">
                  {chainData && chainData.expiries.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Nearest expiry tabs */}
                      {chainData.expiries.slice(0, 3).map((exp) => {
                        const isSelected = chainData.selectedExpiry === exp;
                        const dte = daysBetween(selectedDate, exp);
                        return (
                          <button
                            key={exp}
                            onClick={() => selectExpiry(exp)}
                            className={`shrink-0 rounded-[5px] px-2.5 py-1 text-xs font-bold transition-all cursor-pointer ${
                              isSelected
                                ? "border-2 border-blue-600 dark:border-blue-400 bg-white dark:bg-surface-muted text-blue-700 dark:text-blue-400"
                                : "border border-gray-200 dark:border-white/10 bg-white dark:bg-surface-muted text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
                            }`}
                          >
                            <span>{formatExpiryShort(exp)}</span>{" "}
                            <span className={`text-micro font-semibold ${isSelected ? "text-blue-500 dark:text-blue-300 font-bold" : "text-gray-400 dark:text-gray-500"}`}>
                              ({dte}d)
                            </span>
                          </button>
                        );
                      })}

                      {chainData.expiries.length > 3 && (
                        <div className="relative ml-0.5 shrink-0 pl-1.5 border-l border-gray-200 dark:border-white/10">
                          <button
                            onClick={() => setExpiryDropdownOpen((v) => !v)}
                            className={`shrink-0 rounded-[5px] px-2.5 py-1 text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 border ${
                              !chainData.expiries.slice(0, 3).includes(chainData.selectedExpiry)
                                ? "border-blue-600 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400"
                                : "border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-surface-raised text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10"
                            }`}
                            title="More expiry dates"
                          >
                            <span>
                              {!chainData.expiries.slice(0, 3).includes(chainData.selectedExpiry)
                                ? `${formatExpiryShort(chainData.selectedExpiry)} (${daysBetween(selectedDate, chainData.selectedExpiry)}d)`
                                : `More (${chainData.expiries.length - 3})`}
                            </span>
                            <span className={`text-micro transition-transform ${expiryDropdownOpen ? "rotate-180" : ""}`}>▾</span>
                          </button>

                          {expiryDropdownOpen && (
                            <>
                              <div className="fixed inset-0 z-10" onClick={() => setExpiryDropdownOpen(false)} />
                              <div className="absolute left-0 top-full z-20 mt-1.5 min-w-[170px] max-h-72 overflow-y-auto rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface py-1.5 shadow-2xl text-xs animate-in fade-in slide-in-from-top-1 duration-200">
                                {chainData.expiries.slice(3).map((exp) => (
                                  <button
                                    key={exp}
                                    onClick={() => { selectExpiry(exp); setExpiryDropdownOpen(false); }}
                                    className={`block w-full px-4 py-2 text-left font-semibold transition-colors ${
                                      exp === chainData.selectedExpiry
                                        ? "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300"
                                        : "text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"
                                    }`}
                                  >
                                    {formatExpiryShort(exp)} ({daysBetween(selectedDate, exp)}d)
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex-shrink-0 flex items-center gap-1">
                  <div className="relative">
                    <button
                      onClick={() => setSettingsOpen((v) => !v)}
                      className="rounded-[5px] border border-gray-200 dark:border-white/10 p-1.5 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-white/5 transition"
                      aria-label="Option chain settings"
                      title="Column settings"
                    >
                      <FiSettings size={16} />
                    </button>
                    
                    {settingsOpen && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setSettingsOpen(false)} />
                        <div className="absolute right-0 top-full z-20 mt-1.5 w-[380px] max-w-[calc(100vw-2rem)] rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface p-3.5 shadow-2xl text-xs animate-in fade-in slide-in-from-top-1 duration-200">
                          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                            <div>
                              <div className="mb-1.5 font-bold text-gray-700 dark:text-gray-300">ATM Based On</div>
                              <div className="space-y-0.5 rounded-[5px] bg-gray-50 dark:bg-white/5 p-2">
                                {ATM_BASIS_OPTIONS.map(([key, label]) => (
                                  <label key={key} className="flex cursor-pointer items-center gap-1.5 py-0.5 text-gray-700 dark:text-gray-300">
                                    <input
                                      type="radio"
                                      name="atmBasis"
                                      checked={atmBasis === key}
                                      onChange={() => setAtmBasis(key)}
                                      className="h-3 w-3 cursor-pointer text-emerald-600 focus:ring-emerald-500"
                                    />
                                    {label}
                                  </label>
                                ))}
                                <div className="mt-1.5 border-t border-gray-200 dark:border-white/10 pt-1.5">
                                  <ToggleSwitch checked={showAtmDistance} onChange={() => setShowAtmDistance((v) => !v)} label="ATM Distance" />
                                </div>
                              </div>
                            </div>

                            <div>
                              <div className="mb-1.5 font-bold text-gray-700 dark:text-gray-300">Delta & IV</div>
                              <div className="space-y-0.5 rounded-[5px] bg-gray-50 dark:bg-white/5 p-2">
                                <ToggleSwitch checked={columns.callDelta} onChange={() => toggleColumn("callDelta")} label="Call Delta" />
                                <ToggleSwitch checked={columns.putDelta} onChange={() => toggleColumn("putDelta")} label="Put Delta" />
                                <ToggleSwitch checked={columns.iv} onChange={() => toggleColumn("iv")} label="IV" />
                              </div>
                            </div>

                            <div>
                              <div className="mb-1.5 font-bold text-gray-700 dark:text-gray-300">Open Interest</div>
                              <div className="space-y-0.5 rounded-[5px] bg-gray-50 dark:bg-white/5 p-2">
                                <ToggleSwitch checked={columns.oi} onChange={() => toggleColumn("oi")} label="OI" />
                                <ToggleSwitch checked={columns.lot} onChange={() => toggleColumn("lot")} label="Lot" />
                                <ToggleSwitch checked={columns.oiChange} onChange={() => toggleColumn("oiChange")} label="Change in OI" />
                              </div>
                            </div>

                            <div>
                              <div className="mb-1.5 font-bold text-gray-700 dark:text-gray-300">Greeks</div>
                              <div className="space-y-0.5 rounded-[5px] bg-gray-50 dark:bg-white/5 p-2">
                                <ToggleSwitch checked={columns.theta} onChange={() => toggleColumn("theta")} label="Theta" />
                                <ToggleSwitch checked={columns.vega} onChange={() => toggleColumn("vega")} label="Vega" />
                                <ToggleSwitch checked={columns.gamma} onChange={() => toggleColumn("gamma")} label="Gamma" />
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex items-center justify-between border-t border-gray-100 dark:border-white/10 pt-2.5">
                            <span className="text-label text-gray-400">
                              {Object.values(columns).filter(Boolean).length}/{Object.keys(columns).length} columns
                            </span>
                            <button
                              onClick={resetChainSettings}
                              className="flex items-center gap-1 text-micro font-semibold text-emerald-600 dark:text-emerald-400 transition-colors hover:underline cursor-pointer"
                            >
                              <FiRotateCcw size={11} /> Reset
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {chainError && (
            <div className="mb-3 rounded-[5px] border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
              {chainError}
            </div>
          )}

          {scrubError && (
            <div className="mb-3 rounded-[5px] border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
              Couldn't load that time: {scrubError}
            </div>
          )}

          {displayRows.length > 0 && (
            <div ref={chainScrollRef} className="max-h-[82vh] overflow-x-auto overflow-y-auto rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface shadow-xs custom-scrollbar">
              <table className="w-full min-w-[420px] border-collapse text-label sm:text-xs">
                <thead className="sticky top-0 bg-surface-muted border-b border-gray-200 dark:border-white/10 z-10 shadow-2xs">
                  <tr className="text-label text-gray-500 dark:text-gray-400">
                    {columns.gamma && <th className="px-1.5 py-2 text-center font-semibold bg-emerald-50/30 dark:bg-emerald-950/20">Γ</th>}
                    {columns.vega && <th className="px-1.5 py-2 text-center font-semibold bg-emerald-50/30 dark:bg-emerald-950/20">Vega</th>}
                    {columns.theta && <th className="px-1.5 py-2 text-center font-semibold bg-emerald-50/30 dark:bg-emerald-950/20">Theta</th>}
                    {columns.iv && <th className="px-1.5 py-2 text-center font-semibold bg-emerald-50/30 dark:bg-emerald-950/20">IV</th>}
                    {columns.callDelta && <th className="px-1.5 py-2 text-center font-semibold bg-emerald-50/30 dark:bg-emerald-950/20 w-[13%]">CallΔ</th>}
                    <th className="px-2 py-2 text-right font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/30 w-[16%]">
                      LTP
                    </th>
                    {columns.oi && <th className="px-1.5 py-2 text-right font-semibold bg-emerald-50/30 dark:bg-emerald-950/20 w-[17%]">OI{columns.lot ? " / Lot" : ""}{columns.oiChange ? " (Chg)" : ""}</th>}
                    <th className="py-2 text-center font-extrabold text-gray-800 dark:text-gray-100 bg-gray-100/90 dark:bg-surface w-[16  %] border-x border-gray-200 dark:border-white/10">
                      Strike
                    </th>
                    {columns.oi && <th className="px-1.5 py-2 text-left font-semibold bg-rose-50/30 dark:bg-rose-950/20 w-[17%]">OI{columns.lot ? " / Lot" : ""}{columns.oiChange ? " (Chg)" : ""}</th>}
                    <th className="px-2 py-2 text-left font-bold text-rose-700 dark:text-rose-400 bg-rose-50/40 dark:bg-rose-950/30 w-[16%]">
                      LTP
                    </th>
                    {columns.putDelta && <th className="px-1.5 py-2 text-center font-semibold bg-rose-50/30 dark:bg-rose-950/20 w-[10%]">PutΔ</th>}
                    {columns.iv && <th className="px-1.5 py-2 text-center font-semibold bg-rose-50/30 dark:bg-rose-950/20">IV</th>}
                    {columns.theta && <th className="px-1.5 py-2 text-center font-semibold bg-rose-50/30 dark:bg-rose-950/20">Theta</th>}
                    {columns.vega && <th className="px-1.5 py-2 text-center font-semibold bg-rose-50/30 dark:bg-rose-950/20">Vega</th>}
                    {columns.gamma && <th className="px-1.5 py-2 text-center font-semibold bg-rose-50/30 dark:bg-rose-950/20">Γ</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-white/5 font-medium">
                  {displayRows.map((row) => {
                    const isAtm = row.strike === effectiveAtmStrike;
                    const atmOffset = isAtm
                      ? 0
                      : (strikeIndexByValue.get(row.strike) ?? 0) -
                        (strikeIndexByValue.get(effectiveAtmStrike) ?? 0);
                    const ceItm = displaySpot != null && row.strike < displaySpot;
                    const peItm = displaySpot != null && row.strike > displaySpot;
                    const ceLeg = legsAt(row.strike, "CE")[0] || null;
                    const peLeg = legsAt(row.strike, "PE")[0] || null;
                    const lots = knownLotSize ? Math.round((row.ce?.oi || 0) / knownLotSize) : null;
                    const putLots = knownLotSize ? Math.round((row.pe?.oi || 0) / knownLotSize) : null;
                    const ceNet = netPositionAt(row.strike, "CE");
                    const peNet = netPositionAt(row.strike, "PE");
                    // Same inset box-shadow technique as StrategyBuilder.jsx's chain
                    // table (2026-11-09, for UI parity) — a plain border-t/border-b
                    // on the <tr> is unreliable under border-collapse (the browser's
                    // own border-conflict resolution can land the line on the row
                    // above/below instead), so the ATM line is drawn directly on this
                    // row's own box, which can only ever land on this row.
                    return (
                      <tr
                        key={row.strike}
                        ref={isAtm ? atmRowRef : null}
                        style={
                          isAtm
                            ? { boxShadow: "inset 0 1.5px 0 0 var(--atm-line-color), inset 0 -1.5px 0 0 var(--atm-line-color)" }
                            : undefined
                        }
                        className={`group transition-colors [--atm-line-color:theme(colors.emerald.600)] dark:[--atm-line-color:theme(colors.emerald.400)] ${
                          isAtm
                            ? "relative z-[1] bg-emerald-50 dark:bg-emerald-500/[0.08] font-semibold"
                            : row._anyStale
                            ? "bg-amber-50/40 dark:bg-amber-950/20 hover:bg-amber-50/70"
                            : "hover:bg-gray-50/80 dark:hover:bg-white/5"
                        }`}
                      >
                        {columns.gamma && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.ce?.gamma)}<StaleBadge stale={row.ce?._gammaStale} /></td>}
                        {columns.vega && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.ce?.vega)}<StaleBadge stale={row.ce?._vegaStale} /></td>}
                        {columns.theta && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.ce?.theta)}<StaleBadge stale={row.ce?._thetaStale} /></td>}
                        {columns.iv && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{row.ce?.iv != null ? `${row.ce.iv.toFixed(1)}%` : "-"}<StaleBadge stale={row.ce?._ivStale} /></td>}
                        {columns.callDelta && (
                          <td className={`px-1.5 py-1.5 text-center tabular-nums text-gray-400 ${ceItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                            {formatDelta(row.ce?.delta)}
                            <StaleBadge stale={row.ce?._deltaStale} />
                          </td>
                        )}
                        <td className={`px-2 py-1.5 text-right tabular-nums relative ${ceItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                          {ceNet !== 0 && (
                            <span className={`absolute -top-0.5 right-0.5 z-[1] rounded-full border bg-white dark:bg-surface-muted px-1 text-micro font-bold leading-tight ${ceNet > 0 ? "border-emerald-500 text-emerald-600" : "border-rose-500 text-rose-600"}`}>
                              {ceNet > 0 ? `+${ceNet}` : ceNet}
                            </span>
                          )}
                          {/* An existing leg's controls are ALWAYS shown (never hidden
                              behind hover) — same convention StrategyBuilder.jsx already
                              uses for this. Hiding them behind the hover overlay (like the
                              "add a leg" case below) packed 6 small buttons into one cell,
                              and when the mouse approached them it could cross just outside
                              the cell's actual box, lose :hover, and make the whole overlay
                              vanish before a click landed — reported 2026-12-12. */}
                          {!replayData && ceLeg ? (
                            <div className="flex flex-col items-end justify-center gap-0.5 py-0.5">
                              <span className="text-gray-900 dark:text-gray-100 font-bold font-mono tabular-nums text-xs">
                                {formatPrice(row.ce?.ltp)}
                                <StaleBadge stale={row.ce?._ltpStale} label="no stored price at this minute — showing the last recorded value" />
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                    onClick={() => (ceLeg.action === "buy" ? removeLeg(ceLeg.id) : updateLeg(ceLeg.id, { action: "buy" }))}
                                    title={ceLeg.action === "buy" ? "Click again to remove this leg" : "Switch to Buy"}
                                    className={`rounded-[5px] px-1.5 py-0.5 text-micro font-extrabold transition-colors ${ceLeg.action === "buy" ? "bg-emerald-600 text-white shadow-xs" : "border border-emerald-600 text-emerald-600 hover:bg-emerald-600 hover:text-white"}`}
                                >
                                    B
                                </button>
                                <button
                                    onClick={() => (ceLeg.action === "sell" ? removeLeg(ceLeg.id) : updateLeg(ceLeg.id, { action: "sell" }))}
                                    title={ceLeg.action === "sell" ? "Click again to remove this leg" : "Switch to Sell"}
                                    className={`rounded-[5px] px-1.5 py-0.5 text-micro font-extrabold transition-colors ${ceLeg.action === "sell" ? "bg-rose-600 text-white shadow-xs" : "border border-rose-600 text-rose-600 hover:bg-rose-600 hover:text-white"}`}
                                >
                                    S
                                </button>
                                <button onClick={() => updateQty(ceLeg.id, ceLeg.qty - 1)} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5">−</button>
                                <span className="w-5 text-center text-label font-bold tabular-nums text-gray-800 dark:text-gray-200">{ceLeg.qty}</span>
                                <button onClick={() => updateQty(ceLeg.id, ceLeg.qty + 1)} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5">+</button>
                                <button onClick={() => setChartModal({ strike: row.strike, right: "CE" })} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1 py-0.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center justify-center" title="View contract chart"><FiBarChart2 size={11} /></button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className="text-gray-900 dark:text-gray-100 font-bold font-mono tabular-nums text-xs group-hover:invisible">
                                {formatPrice(row.ce?.ltp)}
                                <StaleBadge stale={row.ce?._ltpStale} label="no stored price at this minute — showing the last recorded value" />
                              </span>
                              <div className="invisible group-hover:visible absolute inset-0 flex items-center justify-center gap-1 bg-white/95 dark:bg-surface/95 backdrop-blur-xs">
                                {!replayData && (
                                  <>
                                    <button
                                      onClick={() => addLeg(row, "CE", "buy")}
                                      className="rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white px-2 py-0.5 text-label font-bold shadow-xs transition"
                                    >
                                      B
                                    </button>
                                    <button
                                      onClick={() => addLeg(row, "CE", "sell")}
                                      className="rounded-[5px] bg-rose-600 hover:bg-rose-500 text-white px-2 py-0.5 text-label font-bold shadow-xs transition"
                                    >
                                      S
                                    </button>
                                  </>
                                )}
                                <button onClick={() => setChartModal({ strike: row.strike, right: "CE" })} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center justify-center" title="View contract chart"><FiBarChart2 size={12} /></button>
                              </div>
                            </>
                          )}
                        </td>
                        {columns.oi && (
                          <td className={`relative p-0 tabular-nums ${ceItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                            <OiBar value={row.ce?.oi} max={maxCeOi} side="ce" />
                            {row.ce?._oiStale && <span className="absolute right-0.5 top-0.5"><StaleBadge stale label="no stored OI at this minute — last recorded value" /></span>}
                            {columns.lot && <div className="px-1 pb-0.5 text-micro text-gray-400 text-right">{lots ?? "-"} lots</div>}
                            {columns.oiChange && row.ce?.oiChange != null && (
                              <div className={`px-1 pb-0.5 text-micro font-semibold text-right ${row.ce.oiChange > 0 ? "text-emerald-600 dark:text-emerald-400" : row.ce.oiChange < 0 ? "text-rose-600 dark:text-rose-400" : "text-gray-400"}`}>
                                {row.ce.oiChange > 0 ? "+" : ""}{formatOiCompact(row.ce.oiChange)}
                              </div>
                            )}
                          </td>
                        )}
                        <td className={`py-1 w-12 text-center border-x border-gray-200 dark:border-white/10 ${isAtm ? "bg-emerald-100/40 dark:bg-emerald-950/40 font-bold" : "bg-gray-50/60 dark:bg-surface-muted/80 group-hover:bg-gray-100/80 dark:group-hover:bg-white/5"}`}>
                          <span
                            className={`inline-flex items-center justify-center rounded-lg px-0.5 py-0.5 text-[0.8125rem] font-bold tabular-nums font-mono leading-none ${
                              isAtm
                                ? "bg-emerald-600 text-white shadow-2xs font-bold"
                                : "border border-gray-300 dark:border-white/10 text-gray-900 dark:text-gray-100"
                            }`}
                          >
                            {row.strike}
                          </span>
                          {showAtmDistance && (
                            <div className="text-micro font-normal text-gray-400">
                              {atmOffset === 0 ? "ATM" : `ATM${atmOffset > 0 ? "+" : ""}${atmOffset}`}
                            </div>
                          )}
                        </td>
                        {columns.oi && (
                          <td className={`relative p-0 tabular-nums ${peItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                            <OiBar value={row.pe?.oi} max={maxPeOi} side="pe" />
                            {row.pe?._oiStale && <span className="absolute left-0.5 top-0.5"><StaleBadge stale label="no stored OI at this minute — last recorded value" /></span>}
                            {columns.lot && <div className="px-1 pb-0.5 text-micro text-gray-400">{putLots ?? "-"} lots</div>}
                            {columns.oiChange && row.pe?.oiChange != null && (
                              <div className={`px-1 pb-0.5 text-micro font-semibold ${row.pe.oiChange > 0 ? "text-emerald-600 dark:text-emerald-400" : row.pe.oiChange < 0 ? "text-rose-600 dark:text-rose-400" : "text-gray-400"}`}>
                                {row.pe.oiChange > 0 ? "+" : ""}{formatOiCompact(row.pe.oiChange)}
                              </div>
                            )}
                          </td>
                        )}
                        <td className={`px-2 py-1.5 text-left tabular-nums relative ${peItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                          {peNet !== 0 && (
                            <span className={`absolute -top-0.5 left-0.5 z-[1] rounded-full border bg-white dark:bg-surface-muted px-1 text-micro font-bold leading-tight ${peNet > 0 ? "border-emerald-500 text-emerald-600" : "border-rose-500 text-rose-600"}`}>
                              {peNet > 0 ? `+${peNet}` : peNet}
                            </span>
                          )}
                          {/* Always-visible controls for an existing leg — see the matching
                              comment on the CE side above for why this isn't hover-only. */}
                          {!replayData && peLeg ? (
                            <div className="flex flex-col items-start justify-center gap-0.5 py-0.5">
                              <span className="text-gray-900 dark:text-gray-100 font-bold font-mono tabular-nums text-xs">
                                {formatPrice(row.pe?.ltp)}
                                <StaleBadge stale={row.pe?._ltpStale} label="no stored price at this minute — showing the last recorded value" />
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                    onClick={() => (peLeg.action === "buy" ? removeLeg(peLeg.id) : updateLeg(peLeg.id, { action: "buy" }))}
                                    title={peLeg.action === "buy" ? "Click again to remove this leg" : "Switch to Buy"}
                                    className={`rounded-[5px] px-1.5 py-0.5 text-micro font-extrabold transition-colors ${peLeg.action === "buy" ? "bg-emerald-600 text-white shadow-xs" : "border border-emerald-600 text-emerald-600 hover:bg-emerald-600 hover:text-white"}`}
                                >
                                    B
                                </button>
                                <button
                                    onClick={() => (peLeg.action === "sell" ? removeLeg(peLeg.id) : updateLeg(peLeg.id, { action: "sell" }))}
                                    title={peLeg.action === "sell" ? "Click again to remove this leg" : "Switch to Sell"}
                                    className={`rounded-[5px] px-1.5 py-0.5 text-micro font-extrabold transition-colors ${peLeg.action === "sell" ? "bg-rose-600 text-white shadow-xs" : "border border-rose-600 text-rose-600 hover:bg-rose-600 hover:text-white"}`}
                                >
                                    S
                                </button>
                                <button onClick={() => updateQty(peLeg.id, peLeg.qty - 1)} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5">−</button>
                                <span className="w-5 text-center text-label font-bold tabular-nums text-gray-800 dark:text-gray-200">{peLeg.qty}</span>
                                <button onClick={() => updateQty(peLeg.id, peLeg.qty + 1)} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5">+</button>
                                <button onClick={() => setChartModal({ strike: row.strike, right: "PE" })} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1 py-0.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center justify-center" title="View contract chart"><FiBarChart2 size={11} /></button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className="text-gray-900 dark:text-gray-100 font-bold font-mono tabular-nums text-xs group-hover:invisible">
                                {formatPrice(row.pe?.ltp)}
                                <StaleBadge stale={row.pe?._ltpStale} label="no stored price at this minute — showing the last recorded value" />
                              </span>
                              <div className="invisible group-hover:visible absolute inset-0 flex items-center justify-center gap-1 bg-white/95 dark:bg-surface/95 backdrop-blur-xs">
                                {!replayData && (
                                  <>
                                    <button
                                      onClick={() => addLeg(row, "PE", "buy")}
                                      className="rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white px-2 py-0.5 text-label font-bold shadow-xs transition"
                                    >
                                      B
                                    </button>
                                    <button
                                      onClick={() => addLeg(row, "PE", "sell")}
                                      className="rounded-[5px] bg-rose-600 hover:bg-rose-500 text-white px-2 py-0.5 text-label font-bold shadow-xs transition"
                                    >
                                      S
                                    </button>
                                  </>
                                )}
                                <button onClick={() => setChartModal({ strike: row.strike, right: "PE" })} className="rounded-[5px] border border-gray-300 dark:border-white/10 px-1.5 py-0.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center justify-center" title="View contract chart"><FiBarChart2 size={12} /></button>
                              </div>
                            </>
                          )}
                        </td>
                        {columns.putDelta && (
                          <td className={`px-1.5 py-1.5 text-center tabular-nums text-gray-400 ${peItm ? "bg-amber-50/40 dark:bg-amber-950/20" : ""} group-hover:bg-gray-100/80 dark:group-hover:bg-white/5`}>
                            {formatDelta(row.pe?.delta)}
                            <StaleBadge stale={row.pe?._deltaStale} />
                          </td>
                        )}
                        {columns.iv && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{row.pe?.iv != null ? `${row.pe.iv.toFixed(1)}%` : "-"}<StaleBadge stale={row.pe?._ivStale} /></td>}
                        {columns.theta && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.pe?.theta)}<StaleBadge stale={row.pe?._thetaStale} /></td>}
                        {columns.vega && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.pe?.vega)}<StaleBadge stale={row.pe?._vegaStale} /></td>}
                        {columns.gamma && <td className="px-1.5 py-1.5 text-center tabular-nums text-gray-400">{formatDelta(row.pe?.gamma)}<StaleBadge stale={row.pe?._gammaStale} /></td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!selectedDate && !chainError && (
            <div className="rounded-[5px] border border-gray-200 dark:border-white/10 bg-surface p-8 text-center text-xs text-gray-400 shadow-xs">
              Pick a symbol and a historical trading day above. The chain is
              real data stored from that day — build legs the same way as
              Strategy Builder, then replay the whole day minute by minute from
              real recorded prices.
            </div>
          )}
        </div>

        {/* Right Column: chart tabs & strategy dock */}
        <div className={`flex-1 min-w-0 flex flex-col ${mobileView !== "all" && mobileView !== "payoff" && mobileView !== "positions" && mobileView !== "upcoming" ? "hidden lg:flex" : ""}`}>
          {legs.length > 0 && (
            <div className="mb-1 flex flex-wrap items-center justify-end gap-2">
              {!replayData && (
                <button
                  onClick={runSimulation}
                  disabled={running || !activeLegs.length}
                  title={!activeLegs.length ? "Check at least one position in the Positions table first" : undefined}
                  className="rounded-[5px] border border-emerald-600 dark:border-emerald-500 bg-white dark:bg-surface px-4 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 shadow-xs transition"
                >
                  {running
                    ? "Loading real prices…"
                    : `▶ Run Simulation (${selectedDate})`}
                </button>
              )}
              {replayData && (
                <button
                  onClick={() => {
                    setReplayData(null);
                    setChartTab("payoff");
                  }}
                  className="rounded-[5px] border border-gray-200 dark:border-gray-700 px-4 py-2 text-xs font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 shadow-xs transition"
                >
                  ← Edit legs
                </button>
              )}
              <button
                onClick={() => setSavedOpen(true)}
                className="rounded-[5px] border border-gray-200 dark:border-gray-700 px-4 py-2 text-xs font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 shadow-xs transition"
              >
                Saved
              </button>
            </div>
          )}

          <ConfirmDialog
            open={resetConfirmOpen}
            title="Reset workspace?"
            message="This clears the current legs and the Upcoming Positions journal for this symbol — permanently, nothing is archived."
            confirmLabel="Reset"
            danger
            onConfirm={doResetWorkspace}
            onCancel={() => setResetConfirmOpen(false)}
          />

          <ConfirmDialog
            open={!!pendingSwitchSymbol}
            title="You will lose all your progress"
            message={
              <>
                Changing the underlying from {symbol} to {pendingSwitchSymbol} will
                discard all your progress. You will have to start again.
                <br />
                <br />
                Are you sure you want to continue?
              </>
            }
            confirmLabel="OK"
            danger
            onConfirm={() => {
              try {
                localStorage.removeItem(SIM_LEGS_KEY_PREFIX + symbol);
                localStorage.removeItem(SIM_LEGS_KEY_PREFIX + pendingSwitchSymbol);
                localStorage.removeItem(SIM_UPCOMING_KEY_PREFIX + symbol);
                localStorage.removeItem(SIM_UPCOMING_KEY_PREFIX + pendingSwitchSymbol);
              } catch {
                /* localStorage unavailable (private mode, etc) — nothing to clean up */
              }
              setSymbol(pendingSwitchSymbol);
              setPendingSwitchSymbol(null);
            }}
            onCancel={() => setPendingSwitchSymbol(null)}
          />

          {savedOpen && (
            <SavedStrategiesModal
              onClose={() => setSavedOpen(false)}
              onLoad={(loadedLegs, underlying) => {
                if (underlying !== symbol) setSymbol(underlying);
                setReplayData(null);
                setChartTab("payoff");
                setLegs(loadedLegs.map((l) => ({ active: true, ...l, id: ++legIdCounter })));
                setSavedOpen(false);
              }}
            />
          )}

          {replayError && (
            <div className="mb-3 rounded-[5px] border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 font-medium">
              {replayError}
            </div>
          )}

          <SquareOffAlertBanner
            alert={squareOffAlert}
            onDismiss={() => setSquareOffAlert(null)}
            context="replay"
          />

          {/* Main Chart & Payoff Card (StockMojo Unified Structure) */}
          <div className={`mb-3 rounded-[5px] border border-gray-200 dark:border-white/10 bg-white dark:bg-surface shadow-sm overflow-hidden flex flex-col transition-colors ${!hasTrade ? "min-h-[82vh]" : ""} ${mobileView === "positions" || mobileView === "upcoming" ? "hidden lg:flex" : "flex"}`}>
            {/* Card Header: Dynamic Tabs on Left, Payoff Setting Toggle on Right */}
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 dark:border-white/10 bg-white dark:bg-surface px-3 sm:px-4 pt-1">
              <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto scrollbar-none sm:gap-4">
                {(hasTrade
                  ? [
                      ["payoff", "Payoff"],
                      ["strategy", "Strategy Chart"],
                      ["nifty", `${symbol} Chart`],
                      ["combined", `Strategy Chart + ${symbol} Chart`],
                    ]
                  : [["payoff", "Ready-Made Strategies"]]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setChartTab(key)}
                    className={`py-2 text-xs font-bold transition-colors cursor-pointer border-b-2 whitespace-nowrap ${
                      chartTab === key
                        ? "border-blue-600 dark:border-blue-400 text-blue-600 dark:text-blue-400"
                        : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {hasTrade && chartTab === "payoff" && (
                <div className="flex shrink-0 items-center gap-2 py-1">
                  <button
                    type="button"
                    onClick={() => setPayoffSettingsOpen((v) => !v)}
                    className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-2.5 py-1 text-label font-semibold transition-all shadow-2xs ${
                      payoffSettingsOpen
                        ? "border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/20"
                        : "border-gray-200 dark:border-white/10 bg-white dark:bg-surface text-gray-600 dark:text-gray-300 hover:border-gray-300 dark:hover:border-white/20"
                    }`}
                    title="Toggle what-if simulation sliders for Underlying spot, Date/Time, and IV"
                  >
                    <span>Payoff setting</span>
                    <span
                      role="switch"
                      aria-checked={payoffSettingsOpen}
                      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ease-in-out ${
                        payoffSettingsOpen ? "bg-[#1677ff] dark:bg-blue-500" : "bg-gray-300 dark:bg-gray-600"
                      }`}
                    >
                      <span
                        className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform duration-200 ease-in-out ${
                          payoffSettingsOpen ? "translate-x-3" : "translate-x-0"
                        }`}
                      />
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* What-If Simulation Sliders Bar (StockMojo style) */}
            {hasTrade && chartTab === "payoff" && payoffSettingsOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-gray-200 dark:border-white/10 bg-blue-50/20 dark:bg-surface-muted/60 px-3 sm:px-4 py-2.5 text-xs animate-in fade-in duration-150">
                <div>
                  <div className="mb-1 flex justify-between font-semibold text-gray-600 dark:text-gray-400">
                    <span>Underlying (Spot)</span>
                    <span className="tabular-nums text-blue-600 dark:text-blue-400 font-bold font-mono">
                      {whatIfResult ? formatPrice(whatIfResult.simSpot) : (displaySpot ? formatPrice(displaySpot * (1 + whatIfSpotPct / 100)) : "—")} ({whatIfSpotPct > 0 ? "+" : ""}{whatIfSpotPct}%)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-10}
                    max={10}
                    step={0.5}
                    value={whatIfSpotPct}
                    onChange={(e) => setWhatIfSpotPct(Number(e.target.value))}
                    className="w-full accent-blue-600 dark:accent-blue-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between font-semibold text-gray-600 dark:text-gray-400">
                    <span>Date / Time Forward</span>
                    <span className="tabular-nums text-blue-600 dark:text-blue-400 font-bold font-mono">+{whatIfDaysForward}d</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={daysToExpiry}
                    step={1}
                    value={whatIfDaysForward}
                    onChange={(e) => setWhatIfDaysForward(Number(e.target.value))}
                    className="w-full accent-blue-600 dark:accent-blue-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between font-semibold text-gray-600 dark:text-gray-400">
                    <span>IV Shift</span>
                    <span className="tabular-nums text-blue-600 dark:text-blue-400 font-bold font-mono">{whatIfIvShift > 0 ? "+" : ""}{whatIfIvShift}pt</span>
                  </div>
                  <input
                    type="range"
                    min={-20}
                    max={20}
                    step={1}
                    value={whatIfIvShift}
                    onChange={(e) => setWhatIfIvShift(Number(e.target.value))}
                    className="w-full accent-blue-600 dark:accent-blue-400 cursor-pointer"
                  />
                </div>
                <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-blue-100 dark:border-blue-900/40 bg-blue-50/70 dark:bg-blue-950/30 px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-gray-800 dark:text-gray-200">Simulated P&L:</span>
                    <span className={`font-mono text-sm font-bold tabular-nums ${whatIfResult && whatIfResult.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                      {whatIfResult ? `${whatIfResult.pnl >= 0 ? "+" : ""}${formatPrice(whatIfResult.pnl)}` : (!activeLegs.length ? "Add positions to calculate" : "—")}
                    </span>
                  </div>
                  {(whatIfSpotPct !== 0 || whatIfDaysForward !== 0 || whatIfIvShift !== 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setWhatIfSpotPct(0);
                        setWhatIfDaysForward(0);
                        setWhatIfIvShift(0);
                      }}
                      className="text-micro font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Reset sliders
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Card Body */}
            {chartTab === "payoff" ? (
              legs.length > 0 && curve.length > 0 ? (
                <div className="flex flex-col md:flex-row divide-y md:divide-y-0 md:divide-x divide-gray-200 dark:divide-white/10 bg-white dark:bg-surface">
                  {/* Left Column: Summary Metrics — one clean vertical list,
                      every row the same shape (label on top, value below),
                      divided by a single hairline each — no mismatched boxes
                      or mobile-only grid clutter (2026-12-13 reorganize). */}
                  <div className="w-full md:w-[190px] shrink-0 flex flex-col divide-y divide-gray-100 dark:divide-white/10 bg-white dark:bg-surface text-xs">
                    {/* P&L */}
                    <div className="px-3 py-2">
                      <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">P&L</div>
                      <div className="flex items-center gap-1.5">
                        <span className={`text-sm font-bold tabular-nums ${(strategyPnl ?? 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          {(strategyPnl ?? 0) >= 0 ? "+" : ""}{Math.round(strategyPnl ?? 0).toLocaleString("en-IN")}
                        </span>
                        <span className={`px-1 py-0.2 rounded-[5px] text-micro font-bold ${
                          (strategyPnl ?? 0) >= 0
                            ? "bg-[#f6ffed] text-[#52c41a] border border-[#b7eb8f] dark:bg-emerald-950/40 dark:border-emerald-800"
                            : "bg-[#fff1f0] text-[#ff4d4f] border border-[#ffccc7] dark:bg-rose-950/40 dark:border-rose-800"
                        }`}>
                          {((marginDetails?.fundsRequired || estMargin) ? (((strategyPnl ?? 0) / (marginDetails?.fundsRequired || estMargin)) * 100).toFixed(2) : "0.00")}%
                        </span>
                      </div>
                    </div>

                    {/* Est. Margin — Funds Req. was a near-duplicate of this
                        (fundsRequired only differs from estMargin when a net
                        debit is blocked alongside the margin), so it's one
                        row now instead of two almost-identical numbers. */}
                    <div className="px-3 py-2">
                      <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">Est. Margin</div>
                      <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {formatMarginCompact(marginDetails?.fundsRequired || estMargin || 0)}
                      </div>
                      {marginDetails?.isHedged && marginDetails?.marginBenefit > 0 && (
                        <div className="mt-1 flex items-center justify-between text-micro bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded-[5px] border border-emerald-200 dark:border-emerald-800">
                          <span className="text-emerald-700 dark:text-emerald-300 font-semibold">Benefit:</span>
                          <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400 font-mono">
                            Saved {formatPrice(marginDetails.marginBenefit)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* POP & Risk : Reward */}
                    <div className="px-3 py-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">POP</div>
                        <div className="text-sm font-bold text-gray-900 dark:text-white tabular-nums">
                          {pop != null ? `${pop.toFixed(0)}%` : "—"}
                        </div>
                      </div>
                      <div className="text-right">
                        <button
                          type="button"
                          onClick={() => setRewardRiskOrder((v) => !v)}
                          className="flex items-center gap-0.5 text-micro font-semibold text-gray-500 hover:text-blue-600 dark:hover:text-blue-400 dark:text-gray-400 cursor-pointer ml-auto mb-0.5 transition-colors"
                          title="Switch between Risk : Reward and Reward : Risk"
                        >
                          <span>{rewardRiskOrder ? "Rew : Risk" : "Risk : Rew"}</span>
                          <span className="text-micro">⇅</span>
                        </button>
                        <div className="text-sm font-bold text-gray-900 dark:text-white tabular-nums">
                          {formatRiskReward(maxProfit, maxLoss, rewardRiskOrder)}
                        </div>
                      </div>
                    </div>

                    {/* Max Profit */}
                    <div className="px-3 py-2">
                      <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">Max Profit</div>
                      <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {activeLegs.length === 0 ? "—" : typeof maxProfit === "number" ? (
                          <>
                            +{formatPrice(maxProfit)}
                            {(marginDetails?.fundsRequired || estMargin) > 0 && (
                              <span className="text-micro font-normal text-emerald-600/80 dark:text-emerald-400/80 ml-1">
                                ({((maxProfit / (marginDetails?.fundsRequired || estMargin)) * 100).toFixed(2)}%)
                              </span>
                            )}
                          </>
                        ) : (
                          maxProfit || "Unlimited"
                        )}
                      </div>
                    </div>

                    {/* Max Loss */}
                    <div className="px-3 py-2">
                      <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">Max Loss</div>
                      <div className="text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                        {activeLegs.length === 0 ? "—" : typeof maxLoss === "number" ? (
                          <>
                            {formatPrice(maxLoss)}
                            {(marginDetails?.fundsRequired || estMargin) > 0 && (
                              <span className="text-micro font-normal text-rose-600/80 dark:text-rose-400/80 ml-1">
                                ({((Math.abs(maxLoss) / (marginDetails?.fundsRequired || estMargin)) * 100).toFixed(2)}%)
                              </span>
                            )}
                          </>
                        ) : (
                          maxLoss || "Unlimited"
                        )}
                      </div>
                    </div>

                    {/* Breakevens */}
                    <div className="px-3 py-2">
                      <div className="text-micro font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-0.5">Breakevens</div>
                      <div className="text-label font-bold text-gray-800 dark:text-gray-200">
                        {breakevens && breakevens.length > 0 ? (
                          breakevens.map((be, idx) => {
                            const pct = displaySpot ? ((be - displaySpot) / displaySpot) * 100 : null;
                            return (
                              <span key={idx}>
                                {idx > 0 && " - "}
                                <span>{Math.round(be).toLocaleString("en-IN")}</span>
                                {pct != null && (
                                  <span className="text-micro font-normal text-gray-500 dark:text-gray-400 ml-0.5">
                                    ({pct >= 0 ? "+" : ""}{pct.toFixed(2)}%)
                                  </span>
                                )}
                              </span>
                            );
                          })
                        ) : (
                          <span className="text-gray-400 font-normal">None</span>
                        )}
                      </div>
                    </div>

                    {/* Greeks */}
                    {netGreeks && (
                      <div className="px-3 py-2 grid grid-cols-3 gap-1">
                        <div className="rounded-[5px] bg-gray-50 dark:bg-gray-800/60 p-1 text-center border border-gray-100 dark:border-gray-800">
                          <div className="text-gray-400 font-bold text-micro">Δ Delta</div>
                          <div className={`font-bold tabular-nums text-xs mt-0.5 ${netGreeks.delta > 0 ? "text-emerald-600 dark:text-emerald-400" : netGreeks.delta < 0 ? "text-rose-600 dark:text-rose-400" : "text-gray-700 dark:text-gray-300"}`}>
                            {netGreeks.delta?.toFixed(2) ?? 0}
                          </div>
                        </div>
                        <div className="rounded-[5px] bg-gray-50 dark:bg-gray-800/60 p-1 text-center border border-gray-100 dark:border-gray-800">
                          <div className="text-gray-400 font-bold text-micro">Θ Theta</div>
                          <div className={`font-bold tabular-nums text-xs mt-0.5 ${netGreeks.theta > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-gray-700 dark:text-gray-300"}`}>
                            {netGreeks.theta?.toFixed(0) ?? 0}/d
                          </div>
                        </div>
                        <div className="rounded-[5px] bg-gray-50 dark:bg-gray-800/60 p-1 text-center border border-gray-100 dark:border-gray-800">
                          <div className="text-gray-400 font-bold text-micro">ν Vega</div>
                          <div className="font-bold tabular-nums text-xs mt-0.5 text-gray-700 dark:text-gray-300">
                            {netGreeks.vega?.toFixed(0) ?? 0}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right Payoff Chart Area */}
                  <div className="flex-1 min-w-0 p-2 sm:p-3 flex flex-col justify-center">
                    <PayoffChart
                      curve={curve}
                      spotPrice={displaySpot}
                      breakevens={breakevens}
                      expectedMove={expectedMove}
                      atmIv={atmIv}
                      yearsRemaining={yearsRemaining}
                      oiData={displayRows}
                      strikeGap={strikeGap}
                    />
                  </div>
                </div>
              ) : upcomingLegs.length > 0 ? (
                <div className="py-16 text-center text-xs text-gray-500 dark:text-gray-400">
                  <div className="mb-2 text-3xl">⏳</div>
                  <p className="text-sm font-bold text-gray-800 dark:text-gray-200">
                    Positions Scheduled for {upcomingLegs[0]?.date && upcomingLegs[0]?.date !== selectedDate ? `${upcomingLegs[0].date} ` : ""}{upcomingLegs[0]?.time ? String(upcomingLegs[0].time).slice(0, 5) : "Later"}
                  </p>
                  <p className="mt-1 text-gray-500 dark:text-gray-400 max-w-sm mx-auto">
                    Current simulated time is {selectedDate} {currentTime}. Move forward to {upcomingLegs[0]?.date && upcomingLegs[0]?.date !== selectedDate ? `${upcomingLegs[0].date} ` : ""}{upcomingLegs[0]?.time ? String(upcomingLegs[0].time).slice(0, 5) : "entry time"} or enter now to view the payoff chart.
                  </p>
                  <div className="mt-4 flex items-center justify-center gap-2">
                    {upcomingLegs[0]?.date && upcomingLegs[0]?.date !== selectedDate ? (
                      <button
                        onClick={() => selectDate(upcomingLegs[0].date, upcomingLegs[0].time)}
                        className="rounded-[5px] bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 transition shadow-xs"
                      >
                        ▶ Jump to {upcomingLegs[0].date} {upcomingLegs[0].time ? String(upcomingLegs[0].time).slice(0, 5) : ""}
                      </button>
                    ) : upcomingLegs[0]?.time ? (
                      <button
                        onClick={() => scrubToTime(upcomingLegs[0].time)}
                        className="rounded-[5px] bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 transition shadow-xs"
                      >
                        ▶ Step to {String(upcomingLegs[0].time).slice(0, 5)}
                      </button>
                    ) : null}
                    <button
                      onClick={enterAllUpcomingNow}
                      className="rounded-[5px] border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-2 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                    >
                      Enter All Now @ {currentTime?.slice(0, 5)}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col p-4">
                  <PresetStrategies
                    data={liveChain || chainData}
                    onApply={applyPreset}
                    fetchExpiryRows={fetchExpiryRows}
                    bare
                  />
                </div>
              )
            ) : null}

            {hasTrade && chartTab === "strategy" && (
              // Full local TradingView Charting Library (client/public/charting_library),
              // same as StrategyBuilder.jsx's own Strategy Chart tab — real
              // drawing tools/indicators/timeframes, built from each leg's
              // REAL stored option bars via lib/tvDatafeed.js's
              // registerStrategy (not the lightweight-charts replay-series
              // approximation StrategyChart.jsx below still uses for the
              // "combined" tab, which needs lightweight-charts' own
              // getChart()/getSeries() API for its crosshair-sync with
              // CandlestickChart — not available from this full widget).
              <div className="p-4">
                <StrategyTradingViewChart symbol={symbol} legs={activeLegs} mode="strategy" height={360} />
              </div>
            )}

            {hasTrade && chartTab === "nifty" && (
              <div className="p-4"><CandlestickChart ref={niftyChartRef} symbol={symbol} date={selectedDate} /></div>
            )}

            {hasTrade && chartTab === "combined" && (
              <div className="p-4 space-y-4">
                <div>{renderStrategyChart(220)}</div>
                <div className="border-t border-gray-100 dark:border-gray-800 pt-4">
                  <CandlestickChart ref={niftyChartRef} symbol={symbol} date={selectedDate} compact />
                </div>
                {legs.length > 0 && (
                  <div className="text-label text-gray-400 dark:text-gray-400 text-center">
                    Crosshair is synced between the two charts above — move it on either one.
                  </div>
                )}
              </div>
            )}
          </div>

          {(legs.length > 0 || upcomingPositions.length > 0) && (
            <div className={`rounded-[5px] border border-gray-200 dark:border-white/10 bg-white dark:bg-surface shadow-sm overflow-hidden backdrop-blur-md transition-colors ${mobileView === "payoff" ? "hidden lg:block" : "block"}`}>
              <div className="flex overflow-x-auto border-b border-gray-200 dark:border-white/10 text-xs font-bold bg-white dark:bg-surface px-4 pt-1 gap-2 sm:gap-4">
                <button
                  onClick={() => setTab("positions")}
                  className={`py-2 text-xs font-bold transition-colors cursor-pointer border-b-2 ${
                    tab === "positions"
                      ? "border-blue-600 dark:border-blue-400 text-blue-600 dark:text-blue-400"
                      : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                  }`}
                >
                  Positions{enteredLegs.length > 0 ? ` (${enteredLegs.length})` : ""}
                </button>
                <button
                  onClick={() => setTab("greeks")}
                  className={`py-2 text-xs font-bold transition-colors cursor-pointer border-b-2 ${
                    tab === "greeks"
                      ? "border-blue-600 dark:border-blue-400 text-blue-600 dark:text-blue-400"
                      : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                  }`}
                >
                  Portfolio Greeks
                </button>
                <button
                  onClick={() => setTab("upcoming")}
                  className={`py-2 text-xs font-bold transition-colors cursor-pointer border-b-2 ${
                    tab === "upcoming"
                      ? "border-blue-600 dark:border-blue-400 text-blue-600 dark:text-blue-400"
                      : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                  }`}
                >
                  Upcoming Positions{(upcomingLegs.length + upcomingPositions.length) > 0 ? ` (${upcomingLegs.length + upcomingPositions.length})` : ""}
                </button>
              </div>

              {tab === "positions" ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-800/40 px-4 py-2.5 text-label">
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allLegsActive}
                          disabled={!!replayData}
                          onChange={toggleSelectAllLegs}
                          className="h-4 w-4 rounded-[5px] border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed"
                        />
                      </label>
                      <button
                        onClick={() => setLegsTopFirst((v) => !v)}
                        className="rounded-full bg-blue-600 px-3 py-0.5 text-label font-bold text-white shadow-2xs hover:bg-blue-700 transition"
                      >
                        {legsTopFirst ? "Top" : "Bottom"}
                      </button>
                      <div className="flex items-center gap-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-[5px] px-2 py-0.5">
                        <span className="text-gray-500 dark:text-gray-400 font-medium">Multiplier:</span>
                        <button
                          onClick={() => bulkAdjustLots(-1)}
                          disabled={!!replayData}
                          className="px-1 text-xs font-bold text-gray-500 hover:text-gray-900 dark:hover:text-gray-100 disabled:opacity-30"
                        >
                          −
                        </button>
                        <span className="w-5 text-center font-bold tabular-nums text-gray-800 dark:text-gray-200">{commonLots ?? "1"}</span>
                        <button
                          onClick={() => bulkAdjustLots(1)}
                          disabled={!!replayData}
                          className="px-1 text-xs font-bold text-gray-500 hover:text-gray-900 dark:hover:text-gray-100 disabled:opacity-30"
                        >
                          +
                        </button>
                        <span className="ml-1 text-gray-400 dark:text-gray-500">|</span>
                        <span className="ml-1 text-gray-500 dark:text-gray-400 font-medium">Qty:</span>
                        <span className="font-bold tabular-nums text-gray-800 dark:text-gray-200">
                          {(commonLots ?? 1) * (legs[0]?.lotSize || knownLotSize)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-1 font-mono tabular-nums text-xs">
                        <span className="text-gray-500 dark:text-gray-400 font-sans font-medium text-label">Total P&L:</span>
                        <span className={`font-bold tabular-nums ${totalLivePnl != null && totalLivePnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          {totalLivePnl != null ? `${totalLivePnl >= 0 ? "+" : ""}${formatPrice(totalLivePnl)}` : "+0"}
                          <span className="ml-1 text-micro font-medium">
                            ({((marginDetails?.fundsRequired || estMargin) ? (((totalLivePnl ?? 0) / (marginDetails?.fundsRequired || estMargin)) * 100).toFixed(2) : "0.00")}%)
                          </span>
                        </span>
                      </div>
                      <ActionTooltip label="Square Off All Open Positions">
                        <button
                          onClick={squareOffAllLegs}
                          disabled={!orderedLegs.some((l) => !l.exit)}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1 font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-30 transition text-label cursor-pointer"
                        >
                          <FiPower className="h-3.5 w-3.5" /> Square Off All
                        </button>
                      </ActionTooltip>
                      <ActionTooltip label="Archive Positions Snapshot">
                        <button
                          onClick={archiveCurrentPosition}
                          disabled={!legs.length}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-gray-200 dark:border-gray-700 px-2.5 py-1 font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30 transition text-label cursor-pointer"
                        >
                          <FiArchive className="h-3.5 w-3.5" /> Archive
                        </button>
                      </ActionTooltip>
                      <ActionTooltip label="Clear All Positions">
                        <button
                          onClick={resetWorkspace}
                          className="rounded-[5px] border border-gray-200 dark:border-gray-700 px-2.5 py-1 font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition text-label cursor-pointer"
                        >
                          Reset/New
                        </button>
                      </ActionTooltip>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] border-collapse text-xs">
                    <thead>
                      <tr className="text-gray-400 dark:text-gray-400 bg-gray-50/40 dark:bg-gray-800/40 border-b border-gray-100 dark:border-gray-800 divide-x divide-gray-100 dark:divide-gray-800">
                        <th className="px-3 py-2 w-8" title="Include in payoff calculation"></th>
                        <th className="px-3 py-2 text-center font-semibold text-label w-12">
                          Side
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label w-14">
                          Lots
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label w-16">
                          Lot Size
                        </th>
                        <th className="px-3 py-2 text-left font-semibold text-label">
                          Expiry
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label">
                          Strike
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label">
                          Type
                        </th>
                        <th className="px-3 py-2 text-right font-semibold text-label">
                          Entry
                        </th>
                        <th className="px-3 py-2 text-right font-semibold text-label">
                          LTP/Exit
                        </th>
                        <th className="px-3 py-2 text-right font-semibold text-label">
                          P&L
                        </th>
                        <th className="px-3 py-2 text-right font-semibold text-label">
                          Margin
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label">
                          SL/TG
                        </th>
                        <th className="px-3 py-2 text-center font-semibold text-label w-20">
                          Exit
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800 font-medium">
                      {orderedLegs.length === 0 ? (
                        <tr>
                          <td colSpan={13} className="px-4 py-8 text-center text-xs text-gray-400 dark:text-gray-500">
                            {upcomingLegs.length > 0 ? (
                              <div className="flex flex-col items-center justify-center gap-2.5">
                                <p className="font-semibold text-gray-700 dark:text-gray-300">
                                  No active positions at {selectedDate} {currentTime}.
                                  <span className="ml-1 text-gray-500 font-normal">
                                    {upcomingLegs.length} position{upcomingLegs.length > 1 ? "s are" : " is"} scheduled to enter at {upcomingLegs[0]?.date && upcomingLegs[0]?.date !== selectedDate ? `${upcomingLegs[0].date} ` : ""}{upcomingLegs[0]?.time ? String(upcomingLegs[0].time).slice(0, 5) : "a later time"}.
                                  </span>
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                  {upcomingLegs[0]?.date && upcomingLegs[0]?.date !== selectedDate ? (
                                    <button
                                      onClick={() => selectDate(upcomingLegs[0].date, upcomingLegs[0].time)}
                                      className="rounded-[5px] bg-blue-600 px-3 py-1 text-xs font-bold text-white hover:bg-blue-700 transition shadow-2xs"
                                    >
                                      ▶ Jump to {upcomingLegs[0].date} {upcomingLegs[0].time ? String(upcomingLegs[0].time).slice(0, 5) : ""}
                                    </button>
                                  ) : upcomingLegs[0]?.time ? (
                                    <button
                                      onClick={() => scrubToTime(upcomingLegs[0].time)}
                                      className="rounded-[5px] bg-blue-600 px-3 py-1 text-xs font-bold text-white hover:bg-blue-700 transition shadow-2xs"
                                    >
                                      ▶ Step to {String(upcomingLegs[0].time).slice(0, 5)}
                                    </button>
                                  ) : null}
                                  <button
                                    onClick={enterAllUpcomingNow}
                                    className="rounded-[5px] border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-1 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                                  >
                                    Enter All Now @ {currentTime?.slice(0, 5)}
                                  </button>
                                  <button
                                    onClick={() => setTab("upcoming")}
                                    className="rounded-[5px] px-2 py-1 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline transition"
                                  >
                                    View Upcoming Positions →
                                  </button>
                                </div>
                              </div>
                            ) : (
                              "No positions added yet. Click Buy (B) or Sell (S) in the Option Chain above."
                            )}
                          </td>
                        </tr>
                      ) : (
                        orderedLegs.map((leg) => {
                        const isFutLeg = leg.type === "FUT";
                        const row = isFutLeg ? null : displayRows.find((r) => r.strike === leg.strike);
                        const liveLtp = isFutLeg
                          ? (leg.expiry === (selectedFutExpiry ?? displayFutExpiry) ? displayFutPrice : null)
                          : row
                            ? leg.type === "CE"
                              ? row.ce?.ltp
                              : row.pe?.ltp
                            : null;
                        const exited = !!leg.exit;
                        const currentLtp = exited ? leg.exit.price : leg.ltpOverride ?? liveLtp;
                        const livePnl = legLivePnl(leg);
                        const included = leg.active !== false;
                        const locked = !!replayData || exited;
                        const canPickStrike = !isFutLeg && leg.expiry === chainData?.selectedExpiry;
                        const replayOutcome = replayData?.legs?.find(
                          (l) => l.strike === leg.strike && l.type === leg.type && l.action === leg.action,
                        );
                        return (
                          <tr
                            key={leg.id}
                            className={`transition-colors divide-x divide-gray-100 dark:divide-gray-800 ${exited ? "bg-surface-muted text-fg-muted" : "hover:bg-gray-50/50 dark:hover:bg-gray-800/50"} ${included ? "" : "opacity-50"}`}
                          >
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={included}
                                disabled={locked}
                                onChange={() => toggleLegActive(leg.id)}
                                title={included ? "Included in payoff calculation — uncheck to exclude" : "Excluded from payoff calculation — check to include"}
                                className="h-4 w-4 cursor-pointer rounded-[5px] border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="px-3 py-2 text-center">
                              <ActionTooltip label={`Flip to ${leg.action === "buy" ? "SELL" : "BUY"}`}>
                                <button
                                  onClick={() => toggleLegSide(leg.id)}
                                  disabled={locked}
                                  className={`w-7 h-6 inline-flex items-center justify-center rounded-[5px] text-xs font-bold transition border cursor-pointer ${
                                    leg.action === "buy"
                                      ? "border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100"
                                      : "border-rose-500 text-rose-600 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100"
                                  } disabled:opacity-70 disabled:cursor-not-allowed`}
                                >
                                  {leg.action === "buy" ? "B" : "S"}
                                </button>
                              </ActionTooltip>
                            </td>
                            <td className="group/lots relative px-3 py-2 text-center">
                              <span className="font-bold tabular-nums text-gray-800 dark:text-gray-200 group-hover/lots:invisible">
                                {leg.qty}
                              </span>
                              {!locked && (
                                <div className="invisible group-hover/lots:visible absolute inset-0 flex items-center justify-center gap-1 bg-white dark:bg-surface">
                                  <button
                                    onClick={() => updateQty(leg.id, leg.qty - 1)}
                                    className="h-5 w-5 flex items-center justify-center rounded-[5px] border border-gray-300 dark:border-white/10 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                    title="Decrease lots"
                                  >
                                    −
                                  </button>
                                  <span className="w-5 text-center text-label font-bold tabular-nums text-gray-800 dark:text-gray-200">{leg.qty}</span>
                                  <button
                                    onClick={() => updateQty(leg.id, leg.qty + 1)}
                                    className="h-5 w-5 flex items-center justify-center rounded-[5px] border border-gray-300 dark:border-white/10 text-label font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer"
                                    title="Increase lots"
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center font-bold tabular-nums text-gray-700 dark:text-gray-300 font-mono text-xs">
                              {leg.lotSize || knownLotSize}
                            </td>
                            <td className="px-3 py-2 text-left">
                              {isFutLeg ? (
                                <span className="text-label font-medium text-gray-700 dark:text-gray-200" title="Changing a futures leg's contract month isn't supported yet">
                                  {formatExpiryShort(leg.expiry)}
                                </span>
                              ) : (
                                <ThemeSelect
                                  value={leg.expiry || ""}
                                  disabled={locked || !chainData?.expiries?.length}
                                  onChange={(e) => updateLegExpiry(leg.id, e.target.value)}
                                  aria-label="Leg expiry"
                                  className="rounded-[5px] border border-line bg-surface-raised px-2 py-0.5 text-label font-medium text-fg"
                                >
                                  {(chainData?.expiries?.includes(leg.expiry) ? chainData.expiries : [leg.expiry, ...(chainData?.expiries || [])]).map((exp) => (
                                    <option key={exp} value={exp}>{formatExpiryShort(exp)}</option>
                                  ))}
                                </ThemeSelect>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center font-bold tabular-nums text-gray-900 dark:text-gray-100 font-mono">
                              {isFutLeg ? (
                                <span className="text-gray-400 dark:text-gray-500">—</span>
                              ) : canPickStrike ? (
                                <div className="inline-flex items-center justify-center gap-1">
                                  <ActionTooltip label="Roll to Lower Strike">
                                    <button
                                      onClick={() => rollLegStrike(leg.id, -1)}
                                      disabled={locked}
                                      className="h-5 w-5 inline-flex items-center justify-center rounded-[5px] border border-gray-200 dark:border-gray-700 text-label font-bold text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30 cursor-pointer"
                                    >
                                      −
                                    </button>
                                  </ActionTooltip>
                                  <span className="tabular-nums px-1">{leg.strike}</span>
                                  <ActionTooltip label="Roll to Higher Strike">
                                    <button
                                      onClick={() => rollLegStrike(leg.id, 1)}
                                      disabled={locked}
                                      className="h-5 w-5 inline-flex items-center justify-center rounded-[5px] border border-gray-200 dark:border-gray-700 text-label font-bold text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30 cursor-pointer"
                                    >
                                      +
                                    </button>
                                  </ActionTooltip>
                                </div>
                              ) : (
                                <span title="Switch this leg's expiry to the currently displayed one to change its strike">
                                  {leg.strike}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <span
                                className={`rounded-[5px] px-2 py-0.5 text-label font-bold ${
                                  leg.type === "CE"
                                    ? "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60"
                                    : leg.type === "PE"
                                      ? "text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60"
                                      : "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60"
                                }`}
                              >
                                {leg.type}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                step="0.05"
                                value={leg.premium}
                                disabled={locked}
                                onChange={(e) => updateLeg(leg.id, { premium: Number(e.target.value) })}
                                title="Entry price — editable"
                                className="w-16 rounded-[5px] border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-1.5 py-0.5 text-right font-mono tabular-nums text-gray-900 dark:text-gray-100 focus:border-blue-500 outline-none disabled:opacity-50 text-xs"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                step="0.05"
                                value={currentLtp ?? ""}
                                disabled={locked}
                                onChange={(e) => updateLeg(leg.id, { ltpOverride: e.target.value === "" ? null : Number(e.target.value) })}
                                title="LTP — editable"
                                className={`w-16 rounded-[5px] border px-1.5 py-0.5 text-right font-mono tabular-nums outline-none focus:border-blue-500 disabled:opacity-50 text-xs ${leg.ltpOverride != null ? "border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-gray-900 dark:text-gray-100" : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"}`}
                              />
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-bold font-mono tabular-nums ${livePnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                            >
                              {livePnl != null ? `${livePnl >= 0 ? "+" : ""}${formatPrice(livePnl)}` : "+0"}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-gray-700 dark:text-gray-300 font-mono text-xs">
                              {leg.action === "sell"
                                ? (() => {
                                    const m = getLegMargin(leg);
                                    return m >= 100000 ? `${(m / 100000).toFixed(2)}L` : formatPrice(m);
                                  })()
                                : <span className="text-gray-400 dark:text-gray-600">—</span>}
                            </td>
                            <td className="px-3 py-2 text-center relative">
                              {exited ? (
                                <ActionTooltip label={`Squared off at ${formatPrice(leg.exit.price)} (${String(leg.exit.time || "").slice(0, 5)})`}>
                                  <span
                                    className={`inline-block rounded-[5px] px-1.5 py-0.5 text-label font-bold cursor-default ${leg.exit.reason === "target" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" : leg.exit.reason === "stop_loss" ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400" : "bg-surface-raised text-fg-muted"}`}
                                  >
                                    {leg.exit.reason === "target" ? "TG Hit" : leg.exit.reason === "stop_loss" ? "SL Hit" : "Squared Off"} · {String(leg.exit.time || "").slice(0, 5)}
                                  </span>
                                </ActionTooltip>
                              ) : leg.slPrice != null || leg.tgPrice != null ? (
                                <ActionTooltip label="Edit Stop Loss / Target">
                                  <button
                                    onClick={() => openSlTgModal(leg)}
                                    disabled={!!replayData}
                                    className="rounded-[5px] px-1 text-left text-label font-semibold leading-tight hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                                  >
                                    {leg.slPrice != null && (
                                      <div className="text-rose-600 dark:text-rose-400 flex items-center gap-1 font-mono tabular-nums font-bold">
                                        <span>SL: {formatPrice(leg.slPrice)}</span>
                                        {leg.slPercent != null && <span className="text-micro opacity-80">({leg.slPercent}%)</span>}
                                      </div>
                                    )}
                                    {leg.tgPrice != null && (
                                      <div className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-mono tabular-nums font-bold">
                                        <span>TG: {formatPrice(leg.tgPrice)}</span>
                                        {leg.tgPercent != null && <span className="text-micro opacity-80">({leg.tgPercent}%)</span>}
                                      </div>
                                    )}
                                  </button>
                                </ActionTooltip>
                              ) : (
                                <ActionTooltip label="Set Stop Loss / Target">
                                  <button
                                    onClick={() => openSlTgModal(leg)}
                                    disabled={!!replayData}
                                    className="rounded-[5px] p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-blue-600 transition disabled:opacity-30 cursor-pointer"
                                  >
                                    <FiTarget size={13} />
                                  </button>
                                </ActionTooltip>
                              )}
                              {replayOutcome?.exitReason && (
                                <div className={`mt-0.5 text-micro font-bold ${replayOutcome.exitReason === "target" ? "text-emerald-600" : "text-rose-600"}`}>
                                  {replayOutcome.exitReason === "target" ? "Target hit" : "SL hit"} @ {replayOutcome.exitTime?.slice(0, 5)}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {exited ? (
                                  <ActionTooltip label="Re-open Position">
                                    <button
                                      onClick={() => reopenLeg(leg.id)}
                                      disabled={!!replayData}
                                      className="text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition disabled:opacity-30 p-1 cursor-pointer"
                                    >
                                      <FiRotateCcw size={13} />
                                    </button>
                                  </ActionTooltip>
                                ) : (
                                  <>
                                    <ActionTooltip label="Square Off Position">
                                      <button
                                        onClick={() => squareOffLeg(leg.id)}
                                        disabled={locked}
                                        className="text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 transition disabled:opacity-30 p-1 cursor-pointer"
                                      >
                                        <FiPower size={13} />
                                      </button>
                                    </ActionTooltip>
                                    <ActionTooltip label="Reset Entry to Current LTP">
                                      <button
                                        onClick={() => resetLegEntryToLtp(leg.id)}
                                        disabled={!!replayData}
                                        className="text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition disabled:opacity-30 p-1 cursor-pointer"
                                      >
                                        <FiRefreshCw size={13} />
                                      </button>
                                    </ActionTooltip>
                                  </>
                                )}
                                <ActionTooltip label="Remove Position">
                                  <button
                                    onClick={() => removeLeg(leg.id)}
                                    disabled={!!replayData}
                                    className="text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 transition disabled:opacity-30 p-1 cursor-pointer"
                                  >
                                    <FiTrash2 size={13} />
                                  </button>
                                </ActionTooltip>
                              </div>
                            </td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                  </div>
                </>
                ) : tab === "greeks" ? (
                  <PortfolioGreeksTable legs={legs} netGreeks={netGreeks} />
                ) : (
                  <div>
                    {/* Scheduled Active Legs (time > currentTime) */}
                    {upcomingLegs.length > 0 && (
                      <div className="border-b border-gray-100 dark:border-gray-800">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50/50 dark:bg-blue-950/30 px-4 py-2.5 text-label border-b border-blue-100/60 dark:border-blue-900/40">
                          <div>
                            <span className="font-bold text-blue-900 dark:text-blue-200">
                              Scheduled Positions ({upcomingLegs.length})
                            </span>
                            <span className="ml-2 text-gray-500 dark:text-gray-400">
                              (Will activate at scheduled date/time. Current: {selectedDate} {currentTime})
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={enterAllUpcomingNow}
                              className="rounded-[5px] bg-blue-600 px-2.5 py-1 text-label font-bold text-white hover:bg-blue-700 transition shadow-2xs"
                            >
                              Enter All Now @ {selectedDate} {currentTime?.slice(0, 5)}
                            </button>
                          </div>
                        </div>
                        <div className="divide-y divide-gray-100 dark:divide-gray-800">
                          {upcomingLegs.map((leg) => (
                            <div key={leg.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-label hover:bg-gray-50/50 dark:hover:bg-gray-800/50 transition">
                              <span
                                className={`w-11 shrink-0 rounded-[5px] px-2 py-0.5 text-center text-micro font-bold text-white shadow-xs ${
                                  leg.action === "buy" ? "bg-emerald-600" : "bg-rose-600"
                                }`}
                              >
                                {leg.action === "buy" ? "BUY" : "SELL"}
                              </span>
                              <span
                                className={`w-8 shrink-0 rounded-[5px] px-2 py-0.5 text-center text-micro font-extrabold ${
                                  leg.type === "CE" ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300" : "bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300"
                                }`}
                              >
                                {leg.type}
                              </span>
                              <span className="font-bold tabular-nums text-gray-900 dark:text-gray-100 font-mono">{leg.strike}</span>
                              <span className="text-gray-400 dark:text-gray-400 font-medium">×{leg.qty} lot{leg.qty > 1 ? "s" : ""}</span>
                              <span className="text-gray-500 dark:text-gray-400 font-mono tabular-nums">
                                Entry: {formatPrice(leg.premium)}
                              </span>
                              <span className="rounded-[5px] bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-micro font-bold font-mono tabular-nums">
                                ⏳ Scheduled @ {leg.date ? `${leg.date} ` : ""}{leg.time ? String(leg.time).slice(0, 5) : "—"}
                              </span>
                              <div className="ml-auto flex items-center gap-2">
                                {leg.date && leg.date !== selectedDate ? (
                                  <button
                                    onClick={() => selectDate(leg.date, leg.time)}
                                    title={`Jump simulator date to ${leg.date} ${leg.time ? String(leg.time).slice(0, 5) : ""}`}
                                    className="rounded-[5px] border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-label font-bold text-blue-600 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900 transition flex items-center gap-1"
                                  >
                                    ▶ Jump to {leg.date} {leg.time ? String(leg.time).slice(0, 5) : ""}
                                  </button>
                                ) : leg.time ? (
                                  <button
                                    onClick={() => scrubToTime(leg.time)}
                                    title={`Step time forward to ${leg.time}`}
                                    className="rounded-[5px] border border-gray-200 dark:border-gray-700 px-2 py-0.5 text-label font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition flex items-center gap-1"
                                  >
                                    ▶ Step to {String(leg.time).slice(0, 5)}
                                  </button>
                                ) : null}
                                <button
                                  onClick={() => enterLegNow(leg.id)}
                                  title={`Activate position right now at ${selectedDate} ${currentTime}`}
                                  className="rounded-[5px] bg-emerald-600 px-2 py-0.5 text-label font-bold text-white hover:bg-emerald-700 transition shadow-2xs"
                                >
                                  Enter Now
                                </button>
                                <button
                                  onClick={() => removeLeg(leg.id)}
                                  title="Remove leg"
                                  className="rounded-[5px] p-1 text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 transition"
                                >
                                  <FiTrash2 size={13} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Archived Strategy Snapshots */}
                    {upcomingPositions.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-800/40 px-4 py-2 text-label">
                          <span className="font-bold text-gray-700 dark:text-gray-300">
                            Archived Strategy Snapshots ({upcomingPositions.length})
                          </span>
                          <button
                            onClick={resetWorkspace}
                            className="rounded-[5px] border border-gray-200 dark:border-gray-700 px-2.5 py-0.5 font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition text-micro"
                          >
                            Reset Workspace
                          </button>
                        </div>
                        <div className="divide-y divide-gray-100 dark:divide-gray-800">
                          {upcomingPositions.map((entry) => {
                            const netCost = entry.legs.reduce(
                              (sum, leg) => sum + (leg.action === "buy" ? -1 : 1) * leg.premium * legMultiplier(leg),
                              0
                            );
                            const orderedEntryLegs = [
                              ...entry.legs.filter((leg) => leg.action === "buy"),
                              ...entry.legs.filter((leg) => leg.action === "sell"),
                            ];
                            return (
                              <div key={entry.id}>
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50/60 dark:bg-gray-800/60 px-4 py-2 text-label">
                                  <div className="font-bold text-gray-800 dark:text-gray-200">
                                    {entry.date}
                                    <span className="ml-2 font-normal text-gray-400 dark:text-gray-400">
                                      {entry.legs.length} leg{entry.legs.length > 1 ? "s" : ""}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <div>
                                      <span className="text-gray-400 dark:text-gray-400 font-medium">Net {netCost >= 0 ? "Credit" : "Debit"}: </span>
                                      <span className={`font-bold tabular-nums ${netCost >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                        {formatPrice(Math.abs(netCost))}
                                      </span>
                                    </div>
                                    <button
                                      onClick={() => removeUpcomingPosition(entry.id)}
                                      title="Remove this entry"
                                      className="rounded-[5px] p-1 text-gray-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600 transition"
                                    >
                                      <FiTrash2 size={13} />
                                    </button>
                                  </div>
                                </div>
                                <div className="divide-y divide-gray-100 dark:divide-gray-800/60">
                                  {orderedEntryLegs.map((leg) => (
                                    <div key={leg.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-label">
                                      <span
                                        className={`w-11 shrink-0 rounded-[5px] px-2 py-0.5 text-center text-micro font-bold text-white shadow-xs ${
                                          leg.action === "buy" ? "bg-emerald-600" : "bg-rose-600"
                                        }`}
                                      >
                                        {leg.action === "buy" ? "BUY" : "SELL"}
                                      </span>
                                      <span
                                        className={`w-8 shrink-0 rounded-[5px] px-2 py-0.5 text-center text-micro font-extrabold ${
                                          leg.type === "CE" ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300" : "bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300"
                                        }`}
                                      >
                                        {leg.type}
                                      </span>
                                      <span className="font-bold tabular-nums text-gray-900 dark:text-gray-100 font-mono">{leg.strike}</span>
                                      <span className="text-gray-400 dark:text-gray-400 font-medium">×{leg.qty} lot{leg.qty > 1 ? "s" : ""}</span>
                                      <span className="ml-auto tabular-nums text-gray-700 dark:text-gray-300 font-mono">
                                        LTP {formatPrice(leg.premium)}
                                      </span>
                                      <span className="tabular-nums text-gray-400 dark:text-gray-400">
                                        @ {leg.time ? String(leg.time).slice(0, 5) : "—"}
                                      </span>
                                      <button
                                        onClick={() => removeUpcomingLeg(entry.id, leg.id)}
                                        title="Remove this leg"
                                        className="rounded-[5px] p-1 text-gray-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600 transition"
                                      >
                                        <FiTrash2 size={12} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {upcomingLegs.length === 0 && upcomingPositions.length === 0 && (
                      <div className="px-4 py-10 text-center text-xs text-gray-400 dark:text-gray-400">
                        No upcoming or archived positions. Positions scheduled for later in the day will appear here.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
        </div>
      </div>

      {chartModal && (
        <ContractChartModal
          symbol={symbol}
          strike={chartModal.strike}
          right={chartModal.right}
          expiry={chainData?.selectedExpiry}
          onClose={() => setChartModal(null)}
          onAddLeg={(action) => {
            const rows = liveChain?.rows || chainData?.rows || [];
            const row = rows.find((r) => r.strike === chartModal.strike) || {
              strike: chartModal.strike,
              ce: {},
              pe: {},
            };
            addLeg(row, chartModal.right, action);
          }}
        />
      )}

      {slTgEditId != null && (
        <PriceSlTgModal
          leg={legs.find((l) => l.id === slTgEditId)}
          ltp={(() => {
            const leg = legs.find((l) => l.id === slTgEditId);
            const row = leg && displayRows.find((r) => r.strike === leg.strike);
            return row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) ?? null : null;
          })()}
          onClose={closeSlTgModal}
          onSave={(patch) => saveSlTgModal(slTgEditId, patch)}
        />
      )}
      <TradeAlertToasts toasts={tradeToasts} onDismiss={dismissToast} />
    </div>
  );
}

