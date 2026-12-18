# Trading Engine Rules

Project-specific rules for anything touching options math, the live tick
path, or broker credentials in this repo. These supplement, never replace,
CLAUDE.md's Hard Rules and Gotchas — if the two ever conflict, CLAUDE.md wins
and this file should be corrected to match it.

## 1. Rounding & float handling in options math

- Do money/premium/P&L arithmetic in plain JS numbers (rupees/points, not
  paise-as-integer) throughout a calculation, and round only once, at the
  final output — never round intermediate values and feed them into the next
  step. `client/src/utils/payoff.js` is the reference: every curve point
  rounds with `Math.round(x * 100) / 100` exactly once, at the point where
  the value is returned/stored, not before.
- Lot/share multipliers are always `qty * lotSize`, never `qty` alone —
  reuse `legMultiplier()` (`payoff.js`) or the equivalent inline pattern in
  `paperPositionService.js` (`lots * lot_size`). Don't hand-roll a new
  multiplier calculation per feature.
- A missing `lotSize` falls back to `1`, never to a hardcoded guess like
  `50` or `75` — a wrong silent fallback is worse than an honestly-wrong
  per-share number. Follow the existing convention in `payoff.js`'s header
  comment and `getLiveContractPrice`'s lot-size fallback chain.
- IV/Greeks come from `server/utils/blackScholes.js` /
  `client/src/utils/blackScholes.js` only — never re-derive a pricing or IV
  formula inline in a controller/component. Both brokers (Angel One, Kotak)
  provide no IV/Greeks themselves; this is the one computation path for them.
- Never use floating-point equality (`===`/`!==`) on a price or Greek. Use an
  epsilon comparison (see `getLiveContractPrice`'s
  `Math.abs(Number(r.strike) - strikeNum) < 0.01` strike match) or
  `toBeCloseTo`-style tolerance in tests.
- Every number this project can't fully verify or compute is either computed
  honestly and labelled as an approximation in a comment (Sharpe ratio, POP,
  margin before the real SPAN model existed) or shown as `—`/null — never a
  fabricated placeholder value. Follow this convention for any new derived
  figure.

## 2. No blocking operations in the live WebSocket tick path

- Nothing in `server/workers/` (the market worker process) or in a
  `marketCache.addTickListener(...)` callback (e.g.
  `paperPositionService.handleLiveTicks`) may perform a synchronous
  filesystem read, a blocking CPU-heavy loop over the full option universe,
  or an `await` on a slow network call directly inside the per-tick hot
  path. Ticks arrive continuously during market hours — any per-tick stall
  there delays every other contract's price update and bracket check.
- DB writes from the tick path must go through the existing buffer
  (`workers/buffer.js` + `workers/databaseWriter.js`): batched bulk
  `INSERT ... VALUES ?`, never row-by-row synchronous writes per tick.
- A per-tick side effect that genuinely needs I/O (e.g. closing a triggered
  SL/target position) must be fired off without blocking the loop that's
  still evaluating the rest of the incoming tick batch — see
  `handleLiveTicks`'s existing pattern of calling `closePosition(...)` and
  attaching `.catch(...)` rather than `await`-ing it inline per tick.
- Nothing under `server/workers/` may `require('express')` or touch
  `req`/`res` (existing Hard Rule, repeated here because it's the rule most
  likely to be violated by "just importing one helper" from a controller).
- When adding a new tick-path side effect, profile it (or reason explicitly
  about its cost) before merging — don't assume "it's just one more check"
  is free at tick frequency.

## 3. Test-before-code for payoff math and execution logic

- Any change to `client/src/utils/payoff.js`, `client/src/utils/blackScholes.js`,
  `server/utils/blackScholes.js`, `server/services/backtestEngine.js`,
  `server/services/optionChainService.js`'s `computeMaxPain`/`computePcr`, or
  `server/services/paperPositionService.js`'s fill/bracket/margin logic must
  start with a failing (or newly-written, currently-passing-for-the-wrong-
  reason) test under `tests/stockmojo-benchmark/` or the existing
  `src/utils/payoff.test.js` / `src/pages/*.test.jsx` suites, written against
  the OLD behavior first, before the code change — then update the test to
  the new expected numbers and confirm it passes against the NEW code.
- A test for this kind of logic must assert actual numbers (hand-worked or
  cross-checked against the formula being tested), not just "it returns
  something" or "it doesn't throw". See
  `tests/stockmojo-benchmark/payoff.test.js` and
  `optionChainAnalytics.test.js` for the expected shape: known strategy ->
  known max profit/loss/breakeven, known OI book -> known max pain strike.
- Before importing any service module in a test, check whether it
  transitively requires `services/workerManager.js` (directly, or via
  `optionChainService.js`/`socketBroadcast.js`). If it does, either avoid
  the import (reproduce the pure function under test instead, as
  `optionChainAnalytics.test.js` does) or neutralize `child_process.fork`
  and `marketHours.isTradingTime/isExtendedHours` before requiring anything,
  as `paperTrading.test.js` does. Never let a test fork the real market
  worker or attempt a live broker login.
- Run `cd server && npm test` and `cd client && npm test` before calling any
  change to these files done.

## 4. Credentials and broker tokens never touch logs

- Broker/API credentials (Angel One, Kotak, Dhan, Upstox, Breeze, Razorpay,
  Delta Exchange) are loaded from `.env` only — never hardcoded, never
  committed, and checked in BOTH `.env` and `.env.example` after any
  credential-related change (this repo has leaked a live key into
  `.env.example` more than once — see CLAUDE.md Gotcha #7 and the Phase 11
  Razorpay-key finding).
- Session tokens obtained after login (Angel One JWT, Kotak session token,
  etc.) stay in-memory only, inside the process that logged in — never
  written to disk, never sent over IPC to another process, never included
  in a socket.io payload to the frontend. See `workers/login.js`'s header
  comment for the existing convention.
- Any new logger must go through `config/logger.js` (Winston), which already
  carries a redaction formatter stripping JWT-shaped strings and every known
  env secret from every log line. Don't `console.log`/`console.error` a raw
  request/response object from a broker auth call — it can contain a token
  even when the surrounding code "only" logs it for debugging.
- Never log a full request body or header set for an auth/login endpoint,
  even at debug level temporarily while developing — redact or omit the
  credential fields explicitly rather than logging the whole payload and
  trusting to remove it later.
- When adding a new broker/API integration, read `config/logger.js`'s
  redaction list first and extend it if the new credential's shape (format,
  prefix, length) wouldn't already be caught by the existing patterns.
