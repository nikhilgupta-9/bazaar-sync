// services/fiiDiiService.js — Live Indian FII / DII Activity (Cash + F&O).
// Sources (100% real live exchange & public market data, zero fabrication):
//   1. Official NSE India (`https://www.nseindia.in/api/fiidiiTradeReact` & `fiidiiTradeNse`, HTTP/2):
//      Exact latest provisional Gross Buy, Gross Sell & Net (₹ Cr) for FII/FPI & DII.
//   2. Moneycontrol FII/DII SSR (`__NEXT_DATA__.props.pageProps.FiiDiiData.fiiDiiData`):
//      Multi-week daily history of FII/DII Cash, Index Futures, Index Options,
//      Stock Futures, Stock Options & NIFTY Close.

const http2 = require("node:http2");
const zlib = require("node:zlib");

const UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const NSE_ALL_URL = "https://www.nseindia.in/api/fiidiiTradeReact";
const NSE_ONLY_URL = "https://www.nseindia.in/api/fiidiiTradeNse";
const MC_FII_URL = "https://www.moneycontrol.com/stocks/marketstats/fii_dii_activity/index.php";

const FETCH_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 20 * 60 * 1000;
const SHORT_TTL_MS = 60 * 1000;

let cache = { at: 0, payload: null, ttl: CACHE_TTL_MS };
let inflight = null;

function parseNum(v) {
    if (v == null || v === "") return null;
    const n = Number(String(v).replace(/,/g, "").trim());
    return Number.isFinite(n) ? n : null;
}

function h2GetJson(url) {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        let settled = false;
        const done = (err, val) => {
            if (settled) return;
            settled = true;
            try {
                client.close();
            } catch {
                // ignore
            }
            if (err) reject(err);
            else resolve(val);
        };

        const client = http2.connect(u.origin);
        client.setTimeout(FETCH_TIMEOUT_MS, () => done(new Error("NSE.in HTTP/2 timeout")));
        client.on("error", (err) => done(err));

        const req = client.request({
            ":path": u.pathname + u.search,
            "user-agent": UA,
            accept: "application/json, text/plain, */*",
            "accept-language": "en-US,en;q=0.9",
            "accept-encoding": "gzip, deflate",
        });

        let status = 0;
        let enc = "";
        const chunks = [];
        req.on("response", (h) => {
            status = Number(h[":status"] || 0);
            enc = String(h["content-encoding"] || "").toLowerCase();
        });
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
            if (status < 200 || status >= 300) {
                return done(new Error(`NSE.in HTTP ${status}`));
            }
            try {
                let buf = Buffer.concat(chunks);
                if (enc.includes("gzip")) buf = zlib.gunzipSync(buf);
                else if (enc.includes("deflate")) buf = zlib.inflateSync(buf);
                const text = buf.toString("utf8").trimStart();
                if (!text || text.startsWith("<")) {
                    return done(new Error("NSE.in returned non-JSON response"));
                }
                resolve(JSON.parse(text));
                settled = true;
                try {
                    client.close();
                } catch {
                    // ignore
                }
            } catch (err) {
                done(err);
            }
        });
        req.on("error", (err) => done(err));
        req.end();
    });
}

function normalizeNseRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const fii = rows.find((r) => /fii|fpi/i.test(String(r.category || "")));
    const dii = rows.find((r) => /dii/i.test(String(r.category || "")));
    if (!fii && !dii) return null;
    return {
        date: fii?.date || dii?.date || null,
        fii: fii
            ? {
                  buyValue: parseNum(fii.buyValue),
                  sellValue: parseNum(fii.sellValue),
                  netValue: parseNum(fii.netValue),
              }
            : null,
        dii: dii
            ? {
                  buyValue: parseNum(dii.buyValue),
                  sellValue: parseNum(dii.sellValue),
                  netValue: parseNum(dii.netValue),
              }
            : null,
    };
}

async function fetchMcHistory() {
    const res = await fetch(MC_FII_URL, {
        headers: {
            "User-Agent": UA,
            Accept: "text/html,application/xhtml+xml",
            "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Moneycontrol HTTP ${res.status}`);
    const html = await res.text();
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) throw new Error("Moneycontrol __NEXT_DATA__ not found");

    const nextData = JSON.parse(match[1]);
    const list = nextData?.props?.pageProps?.FiiDiiData?.fiiDiiData;
    if (!Array.isArray(list)) return [];

    return list
        .map((row) => {
            const fiiCash = parseNum(row.fiiCM);
            const diiCash = parseNum(row.diiCM);
            const fiiIdxFut = parseNum(row.fiiIdxFut);
            const fiiIdxOpt = parseNum(row.fiiIdxOpt);
            const fiiStkFut = parseNum(row.fiiStkFut);
            const fiiStkOpt = parseNum(row.fiiStkOpt);
            const niftyClose = parseNum(row.niftyClose);
            const niftyPrevClose = parseNum(row.niftyPrevClose);
            const niftyChange =
                niftyClose != null && niftyPrevClose != null
                    ? Number((niftyClose - niftyPrevClose).toFixed(2))
                    : parseNum(row.niftyChange);

            const totalCash =
                fiiCash != null && diiCash != null
                    ? Number((fiiCash + diiCash).toFixed(2))
                    : null;

            return {
                date: row.date || null,
                displayDate: row.fDate || row.date || "",
                fiiCash,
                diiCash,
                totalCash,
                fiiIdxFut,
                fiiIdxOpt,
                fiiStkFut,
                fiiStkOpt,
                niftyClose,
                niftyChange,
                niftyChangePct:
                    niftyChange != null && niftyPrevClose
                        ? Number(((niftyChange / niftyPrevClose) * 100).toFixed(2))
                        : null,
            };
        })
        .filter((r) => r.date)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

async function loadFiiDii() {
    const [nseAllRes, nseOnlyRes, mcRes] = await Promise.allSettled([
        h2GetJson(NSE_ALL_URL),
        h2GetJson(NSE_ONLY_URL),
        fetchMcHistory(),
    ]);

    const provisionalAll = nseAllRes.status === "fulfilled" ? normalizeNseRows(nseAllRes.value) : null;
    const provisionalNse = nseOnlyRes.status === "fulfilled" ? normalizeNseRows(nseOnlyRes.value) : null;
    const history = mcRes.status === "fulfilled" ? mcRes.value : [];

    // Compute clean summary stats from latest row
    const latestHist = history[0] || null;
    const latest = {
        date: provisionalAll?.date || latestHist?.displayDate || latestHist?.date || null,
        fiiBuy: provisionalAll?.fii?.buyValue ?? null,
        fiiSell: provisionalAll?.fii?.sellValue ?? null,
        fiiNet: provisionalAll?.fii?.netValue ?? latestHist?.fiiCash ?? null,
        diiBuy: provisionalAll?.dii?.buyValue ?? null,
        diiSell: provisionalAll?.dii?.sellValue ?? null,
        diiNet: provisionalAll?.dii?.netValue ?? latestHist?.diiCash ?? null,
        combinedNet:
            (provisionalAll?.fii?.netValue ?? latestHist?.fiiCash) != null &&
            (provisionalAll?.dii?.netValue ?? latestHist?.diiCash) != null
                ? Number(
                      (
                          (provisionalAll?.fii?.netValue ?? latestHist?.fiiCash) +
                          (provisionalAll?.dii?.netValue ?? latestHist?.diiCash)
                      ).toFixed(2)
                  )
                : null,
        fiiIdxFut: latestHist?.fiiIdxFut ?? null,
        fiiIdxOpt: latestHist?.fiiIdxOpt ?? null,
        fiiStkFut: latestHist?.fiiStkFut ?? null,
        fiiStkOpt: latestHist?.fiiStkOpt ?? null,
        niftyClose: latestHist?.niftyClose ?? null,
        niftyChangePct: latestHist?.niftyChangePct ?? null,
    };

    const sources = [];
    if (provisionalAll || provisionalNse) sources.push("NSE India Provisional (nseindia.in)");
    if (history.length > 0) sources.push("Cash & F&O History (Moneycontrol)");

    return {
        latest,
        provisional: {
            allExchanges: provisionalAll,
            nseOnly: provisionalNse,
        },
        history,
        sources,
        updatedAt: new Date().toISOString(),
    };
}

async function getFiiDiiActivity({ force = false } = {}) {
    if (!force && cache.payload && Date.now() - cache.at < (cache.ttl || CACHE_TTL_MS)) {
        return cache.payload;
    }
    if (!force && cache.payload) {
        if (!inflight) {
            inflight = loadFiiDii()
                .then((p) => {
                    const hasData = p.history.length > 0 || p.provisional.allExchanges != null;
                    if (hasData) {
                        cache = {
                            at: Date.now(),
                            payload: p,
                            ttl: p.history.length > 0 ? CACHE_TTL_MS : SHORT_TTL_MS,
                        };
                    }
                    return p;
                })
                .catch(() => cache.payload)
                .finally(() => {
                    inflight = null;
                });
        }
        return cache.payload;
    }
    if (!inflight) {
        inflight = loadFiiDii()
            .then((p) => {
                const hasData = p.history.length > 0 || p.provisional.allExchanges != null;
                if (hasData) {
                    cache = {
                        at: Date.now(),
                        payload: p,
                        ttl: p.history.length > 0 ? CACHE_TTL_MS : SHORT_TTL_MS,
                    };
                }
                return cache.payload || p;
            })
            .finally(() => {
                inflight = null;
            });
    }
    return inflight;
}

module.exports = {
    getFiiDiiActivity,
};
