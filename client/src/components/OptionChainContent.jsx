// components/OptionChainContent.jsx
//
// Educational/SEO content below the Option Chain table (2026-11-10 request:
// "jaise stockmojo.in/option-chain pe hai, but hamare brand ke saath"). This
// is original copy, in Bazaar Sync's own voice — not stockmojo's text — and
// the "Related Tools" grid only links pages that actually exist in this app
// (same no-dead-links convention Home.jsx already follows).
import { useState } from "react";
import { Link } from "react-router-dom";
import { FiChevronDown } from "react-icons/fi";

const FAQ_ITEMS = [
    {
        q: "What is an option chain?",
        a: "A table listing every Call (CE) and Put (PE) contract for an underlying at a given expiry, strike by strike — LTP, Open Interest, change in OI, volume, IV and the Greeks for each side, with the strike itself running down the centre.",
    },
    {
        q: "Which columns actually matter for a quick read?",
        a: "LTP, OI and Change in OI are the core three — OI shows where positions are built up, Change in OI shows what happened TODAY specifically. Delta and IV matter once you're pricing a specific strike. Turn the rest on from Settings only when you need them — this chain keeps optional columns hidden by default so the table stays readable.",
    },
    {
        q: "Where do the Greeks and IV come from?",
        a: "Bazaar Sync's live feed streams price and OI directly — this chain computes IV and Delta/Gamma/Theta/Vega itself from each contract's live price via Black-Scholes, the same engine the Strategy Builder's payoff math uses.",
    },
    {
        q: "What does high OI at a strike signal?",
        a: "A strike with unusually heavy Call OI often acts as resistance (writers expect price to stay below it); heavy Put OI often acts as support (writers expect price to stay above it). It's a crowd-positioning signal, not a guarantee — price moves through heavily-OI'd strikes often enough that this is read alongside EPM/Max Pain, not alone.",
    },
    {
        q: "Live vs. Historical — what's the difference here?",
        a: "Use the Live / Historical toggle at the top of this page. Live streams Bazaar Sync's real-time feed during market hours. Historical replays a specific PAST day's chain, minute by minute, exactly as it happened — real stored data, not a live feed (the same engine Simulator uses).",
    },
    {
        q: "How often does the data refresh?",
        a: "Every tick the broker feed sends during market hours (roughly every few seconds per contract). Outside market hours, or if the live feed is down, this falls back to the last stored snapshot in the database — never a fabricated number.",
    },
];

const HOW_TO_STEPS = [
    { title: "Pick the symbol", body: "NIFTY, BANKNIFTY, FINNIFTY or any F&O stock, using the prev/next arrows or the symbol search." },
    { title: "Choose the expiry", body: "The dropdown lists every expiry the exchange has listed — only the nearest one streams truly live; others fall back to the last stored chain." },
    { title: "Find the ATM strike", body: "Highlighted in the centre column — this is where Call and Put premiums are closest to each other and where most of the day's real activity concentrates." },
    { title: "Scan OI and Change in OI side by side", body: "A strike with high OI AND today's Change in OI moving the same direction is where fresh positioning is actually happening right now, not just old open interest sitting there." },
    { title: "Cross-check with EPM and Max Pain", body: "EPM (above the table) gives a sentiment-skewed expected range for the day; Max Pain gives the strike where option writers lose the least — neither predicts price, but together with OI they build a fuller picture." },
];

function FaqItem({ q, a }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="border-b border-line last:border-0">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 py-3 px-2 -mx-2 rounded-[5px] text-left text-xs sm:text-sm font-semibold text-fg hover:bg-surface-hover transition-colors cursor-pointer"
            >
                <span>{q}</span>
                <FiChevronDown size={16} className={`shrink-0 text-fg-subtle transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
            {open && <p className="pb-3 px-0 text-xs leading-relaxed text-fg-muted">{a}</p>}
        </div>
    );
}

export default function OptionChainContent({ symbol }) {
    const sym = (symbol || "NIFTY").toUpperCase();
    return (
        <div className="w-full pt-2 pb-4 space-y-4">
            {/* Intro */}
            <div className="rounded-[5px] border border-line bg-surface p-4 sm:p-6 shadow-xs">
                <h1 className="text-sm sm:text-base font-bold text-fg">{sym} Option Chain — Live, Real-Time</h1>
                <p className="mt-2 text-xs leading-relaxed text-fg-muted max-w-4xl">
                    Bazaar Sync streams the {sym} option chain live during market hours — real LTP, Open Interest,
                    Change in OI, volume, and Greeks for every strike. For a past trading day instead
                    of right now, switch to <Link to="/simulator" className="text-emerald-600 dark:text-emerald-400 hover:underline font-semibold">Simulator</Link>{" "}
                    — it replays stored historical data minute by minute.
                </p>
            </div>

            {/* Explainers */}
            <div className="rounded-[5px] border border-line bg-surface p-4 sm:p-6 shadow-xs space-y-4">
                <h2 className="text-sm sm:text-base font-bold text-fg">Understanding This Chain</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="rounded-[5px] border border-line bg-surface-muted/60 p-3.5">
                        <h3 className="text-xs font-bold text-fg mb-1.5">Open Interest (OI)</h3>
                        <p className="text-xs leading-relaxed text-fg-muted">
                            OI is the number of contracts currently open at a strike — it rises when new positions are opened and falls when
                            they're closed, independent of price. Heavy Call OI often behaves like resistance; heavy Put OI often behaves like support.
                        </p>
                    </div>
                    <div className="rounded-[5px] border border-line bg-surface-muted/60 p-3.5">
                        <h3 className="text-xs font-bold text-fg mb-1.5">Reading the Greeks</h3>
                        <p className="text-xs leading-relaxed text-fg-muted">
                            <b className="text-fg">Delta</b> measures premium sensitivity per ₹1 move in {sym}. <b className="text-fg">Theta</b> tracks daily time decay,
                            <b className="text-fg"> Gamma</b> measures Delta's rate of change near ATM, and <b className="text-fg">Vega</b> tracks sensitivity to IV shifts.
                        </p>
                    </div>
                    <div className="rounded-[5px] border border-line bg-surface-muted/60 p-3.5">
                        <h3 className="text-xs font-bold text-fg mb-1.5">Using OI &amp; EPM Range</h3>
                        <p className="text-xs leading-relaxed text-fg-muted">
                            Peak Call and Put OI strikes mark where option writers cluster. Pair that with the EPM band above the table (an IV-based
                            expected move skewed by PCR and OI change) for an approximate trading range.
                        </p>
                    </div>
                </div>
            </div>

            {/* How to read it */}
            <div className="rounded-[5px] border border-line bg-surface p-4 sm:p-6 shadow-xs">
                <h2 className="text-sm sm:text-base font-bold text-fg mb-3">How to Read the {sym} Option Chain</h2>
                <ol className="space-y-3">
                    {HOW_TO_STEPS.map((step, i) => (
                        <li key={step.title} className="flex gap-3">
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-micro font-bold text-white mt-0.5">
                                {i + 1}
                            </span>
                            <div>
                                <div className="text-xs font-bold text-fg">{step.title}</div>
                                <div className="text-xs text-fg-muted leading-relaxed mt-0.5">{step.body}</div>
                            </div>
                        </li>
                    ))}
                </ol>
            </div>

            {/* FAQ */}
            <div className="rounded-[5px] border border-line bg-surface p-4 sm:p-6 shadow-xs">
                <h2 className="text-sm sm:text-base font-bold text-fg mb-2">Frequently Asked Questions</h2>
                <div>
                    {FAQ_ITEMS.map((item) => (
                        <FaqItem key={item.q} q={item.q} a={item.a} />
                    ))}
                </div>
            </div>
        </div>
    );
}
