// utils/marketUtils.js
const nseHolidayService = require("../services/nseHolidayService");

// Fixed national market holidays (fallback before DB nse_holidays finishes loading).
const FIXED_HOLIDAY_MMDD = new Set(["01-26", "08-15", "10-02", "12-25"]);

class MarketHours {
  constructor() {
    // Indian market timings (IST)
    this.MARKET_OPEN = '09:15';
    this.MARKET_CLOSE = '15:30';
    this.PRE_OPEN_START = '09:00';
    this.POST_CLOSE_END = '15:40';
    this._holidayMap = {};
    this._loadedYears = new Set();
    this._refreshPromise = null;
  }

  _ensureHolidaysLoaded(year) {
    if (this._loadedYears.has(year) || this._refreshPromise) return;
    this._refreshPromise = nseHolidayService
      .getHolidaysForYears([year, year + 1])
      .then((map) => {
        Object.assign(this._holidayMap, map || {});
        this._loadedYears.add(year);
        this._loadedYears.add(year + 1);
      })
      .catch(() => {
        // Non-fatal: fixed national holidays & weekend check still protect us.
      })
      .finally(() => {
        this._refreshPromise = null;
      });
  }

  _istDateString(istDate) {
    const y = istDate.getFullYear();
    const m = String(istDate.getMonth() + 1).padStart(2, "0");
    const d = String(istDate.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  isHoliday(istDate) {
    const y = istDate.getFullYear();
    this._ensureHolidaysLoaded(y);
    const ymd = this._istDateString(istDate);
    if (this._holidayMap[ymd]) return true;
    return FIXED_HOLIDAY_MMDD.has(ymd.slice(5));
  }

  /**
   * Check if current time is within market trading hours
   */
  isTradingTime(date = new Date()) {
    const istDate = this.convertToIST(date);
    const day = istDate.getDay();
    
    // Weekends (Saturday=6, Sunday=0) & NSE holidays
    if (day === 0 || day === 6) return false;
    if (this.isHoliday(istDate)) return false;
    
    const currentTime = this.getTimeString(istDate);
    return currentTime >= this.MARKET_OPEN && currentTime <= this.MARKET_CLOSE;
  }

  /**
   * Check if market is in pre-open or post-close session
   */
  isExtendedHours(date = new Date()) {
    const istDate = this.convertToIST(date);
    const day = istDate.getDay();
    if (day === 0 || day === 6 || this.isHoliday(istDate)) return false;
    const currentTime = this.getTimeString(istDate);
    
    return (currentTime >= this.PRE_OPEN_START && currentTime < this.MARKET_OPEN) ||
           (currentTime > this.MARKET_CLOSE && currentTime <= this.POST_CLOSE_END);
  }

  /**
   * Get next market open time
   */
  getNextMarketOpen(date = new Date()) {
    const istDate = this.convertToIST(date);
    const nextDay = new Date(istDate);
    
    // If after market close (or currently on a holiday/weekend), move forward
    if (this.getTimeString(istDate) > this.MARKET_CLOSE || this.isHoliday(istDate)) {
      nextDay.setDate(nextDay.getDate() + 1);
    }
    
    // Skip weekends & NSE holidays
    let guard = 0;
    while ((nextDay.getDay() === 0 || nextDay.getDay() === 6 || this.isHoliday(nextDay)) && guard < 15) {
      nextDay.setDate(nextDay.getDate() + 1);
      guard++;
    }
    
    // Set to market open time
    const [hours, minutes] = this.MARKET_OPEN.split(':');
    nextDay.setHours(parseInt(hours), parseInt(minutes), 0, 0);
    
    return nextDay;
  }

  /**
   * Get current time as string (HH:MM)
   */
  getTimeString(date) {
    return date.toTimeString().slice(0, 5);
  }

  /**
   * Convert to IST (UTC+5:30)
   */
  convertToIST(date) {
    const istOffset = 5.5 * 60 * 60 * 1000;
    return new Date(date.getTime() + (date.getTimezoneOffset() * 60 * 1000) + istOffset);
  }
}

module.exports = { marketHours: new MarketHours() };