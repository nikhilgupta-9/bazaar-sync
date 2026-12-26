// cron/tuesdayDecayMonitor.js — Auto-monitor OPEN Tuesday Decay legs every 2 minutes
// during NSE market hours (Mon–Fri, 09:15–15:30 IST) so 50% decay profit-booking and
// rebalancing execute automatically without manual "Check Ticks" button clicks.

const cron = require("node-cron");
const tuesdayDecayService = require("../services/tuesdayDecayService");

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
let task = null;

function isWithinMarketWindow(date = new Date()) {
    const ist = new Date(date.getTime() + IST_OFFSET_MS);
    const dow = ist.getUTCDay(); // 1=Mon..5=Fri
    if (dow < 1 || dow > 5) return false;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function schedule() {
    if (task) return task;
    task = cron.schedule(
        "*/2 9-15 * * 1-5",
        async () => {
            if (!isWithinMarketWindow()) return;
            try {
                await tuesdayDecayService.monitorOpenLegs();
            } catch (err) {
                console.error("[cron:tuesdayDecayMonitor]", err.message);
            }
        },
        { timezone: "Asia/Kolkata" }
    );
    console.log("[cron:tuesdayDecayMonitor] Scheduled: every 2 min, Mon–Fri 09:15–15:30 IST");
    return task;
}

function unschedule() {
    if (task) {
        task.stop();
        task = null;
    }
}

module.exports = { schedule, unschedule, isWithinMarketWindow };
