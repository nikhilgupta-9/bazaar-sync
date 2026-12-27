// services/indexConstituentsService.js — Official NSE index constituent CSV loader
// with atomic persistent disk cache (7-day TTL). Provides exact stock symbol lists
// for NIFTY 50 / Next 50 / 100 / 200 / 500 / Midcap 100 / Midcap Select /
// Smallcap 100 / all NSE sector indices, plus official NSE `Industry` labels.

const fs = require("fs");
const os = require("os");
const path = require("path");

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — NSE rebalances quarterly/semi-annually
const FETCH_TIMEOUT_MS = 8000;

const CACHE_DIR = (() => {
    if (process.env.CACHE_DIR) return path.resolve(process.env.CACHE_DIR);
    const persistent = path.join(os.homedir(), "bazaar-data");
    if (fs.existsSync(persistent)) return path.join(persistent, "cache");
    return path.join(__dirname, "..", "data", "cache");
})();
const CACHE_FILE = path.join(CACHE_DIR, "index_constituents.json");

const NSE_CSV_MAP = {
    NIFTY: "ind_nifty50list.csv",
    NIFTYNXT50: "ind_niftynext50list.csv",
    "NIFTY 100": "ind_nifty100list.csv",
    "NIFTY 200": "ind_nifty200list.csv",
    "NIFTY 500": "ind_nifty500list.csv",
    "NIFTY MIDCAP 100": "ind_niftymidcap100list.csv",
    MIDCPNIFTY: "ind_niftymidcapselect_list.csv",
    "NIFTY SMLCAP 100": "ind_niftysmallcap100list.csv",
    BANKNIFTY: "ind_niftybanklist.csv",
    FINNIFTY: "ind_niftyfinancelist.csv",
    "NIFTY AUTO": "ind_niftyautolist.csv",
    "NIFTY ENERGY": "ind_niftyenergylist.csv",
    "NIFTY FMCG": "ind_niftyfmcglist.csv",
    "NIFTY IT": "ind_niftyitlist.csv",
    "NIFTY MEDIA": "ind_niftymedialist.csv",
    "NIFTY METAL": "ind_niftymetallist.csv",
    "NIFTY PHARMA": "ind_niftypharmalist.csv",
    "NIFTY PSU BANK": "ind_niftypsubanklist.csv",
    "NIFTY REALTY": "ind_niftyrealtylist.csv",
};

let memCache = { at: 0, byIndex: {}, industryBySymbol: {}, nameBySymbol: {} };
let inflight = null;

function parseCsvLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === "," && !inQuotes) {
            out.push(cur.trim());
            cur = "";
        } else {
            cur += ch;
        }
    }
    out.push(cur.trim());
    return out;
}

function parseNseConstituentCsv(csvText) {
    const lines = String(csvText || "")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
    if (lines.length < 2) return null;
    const header = lines[0].toLowerCase();
    // Reject HTML 404/error pages returned with HTTP 200
    if (!header.includes("company name") || !header.includes("symbol")) return null;

    const symbols = [];
    const industries = {};
    const names = {};
    for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = cols[0];
        const industry = cols[1];
        const sym = String(cols[2] || "").trim().toUpperCase();
        if (!sym || !/^[A-Z0-9&_-]+$/.test(sym)) continue;
        symbols.push(sym);
        if (industry) industries[sym] = industry;
        if (name) names[sym] = name;
    }
    if (!symbols.length) return null;
    return { symbols: Array.from(new Set(symbols)), industries, names };
}

function loadFromDisk() {
    try {
        if (!fs.existsSync(CACHE_FILE)) return false;
        const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
        if (!raw || !raw.byIndex || typeof raw.byIndex !== "object") return false;
        if (!Object.keys(raw.byIndex).length) return false;
        memCache = {
            at: Number(raw.savedAt) || 0,
            byIndex: raw.byIndex || {},
            industryBySymbol: raw.industryBySymbol || {},
            nameBySymbol: raw.nameBySymbol || {},
        };
        return true;
    } catch (err) {
        console.warn("[IndexConstituents] Disk cache read failed:", err.message);
        return false;
    }
}

function saveToDisk(data) {
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const tmp = `${CACHE_FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ savedAt: data.at, ...data }));
        fs.renameSync(tmp, CACHE_FILE);
    } catch (err) {
        console.warn("[IndexConstituents] Disk cache write failed:", err.message);
    }
}

async function fetchOne(filename) {
    try {
        const res = await fetch(`https://www.niftyindices.com/IndexConstituent/${filename}`, {
            headers: { "User-Agent": "Mozilla/5.0" },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const txt = await res.text();
        return parseNseConstituentCsv(txt);
    } catch {
        return null;
    }
}

async function refreshConstituents() {
    if (inflight) return inflight;
    inflight = (async () => {
        const nextByIndex = { ...memCache.byIndex };
        const nextIndustry = { ...memCache.industryBySymbol };
        const nextNames = { ...memCache.nameBySymbol };

        const entries = Object.entries(NSE_CSV_MAP);
        await Promise.all(
            entries.map(async ([indexSym, filename]) => {
                const parsed = await fetchOne(filename);
                if (!parsed) return;
                nextByIndex[indexSym] = parsed.symbols;
                Object.assign(nextIndustry, parsed.industries);
                Object.assign(nextNames, parsed.names);
            })
        );

        if (Object.keys(nextByIndex).length > 0) {
            memCache = {
                at: Date.now(),
                byIndex: nextByIndex,
                industryBySymbol: nextIndustry,
                nameBySymbol: nextNames,
            };
            saveToDisk(memCache);
        }
        return memCache;
    })().finally(() => {
        inflight = null;
    });
    return inflight;
}

function getCached() {
    if (!Object.keys(memCache.byIndex).length) loadFromDisk();
    return memCache;
}

async function ensureConstituents({ allowNetwork = true } = {}) {
    getCached();
    const isFresh = Object.keys(memCache.byIndex).length >= Object.keys(NSE_CSV_MAP).length && Date.now() - memCache.at < CACHE_TTL_MS;
    if (!isFresh && allowNetwork) {
        await refreshConstituents();
    }
    return memCache;
}

function getAllConstituentSymbols() {
    const c = getCached();
    const set = new Set();
    for (const syms of Object.values(c.byIndex)) {
        for (const s of syms || []) set.add(s);
    }
    return Array.from(set);
}

module.exports = {
    getCached,
    ensureConstituents,
    refreshConstituents,
    getAllConstituentSymbols,
    NSE_CSV_MAP,
};
