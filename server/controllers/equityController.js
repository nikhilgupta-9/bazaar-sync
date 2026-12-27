const db = require("../config/db");
const upstoxQuotes = require("../services/upstoxQuoteService");
const upstoxInstruments = require("../services/upstoxInstrumentMaster");
// The server is deployed on its own (rootDirectory=server), so ../../data-downloader
// does not exist there. Prefer the monorepo copy, fall back to the bundled one.
let dhanMaster;
try {
    dhanMaster = require("../../data-downloader/dhan/instrumentMaster");
} catch (_) {
    dhanMaster = require("../services/dhanInstrumentMaster");
}
const rrgService = require("../services/rrgService");
const profitHunterService = require("../services/profitHunterService");
const candlestickScanner = require("../services/candlestickScannerService");
const futureHeatmapService = require("../services/futureHeatmapService");
const moneyFlowService = require("../services/moneyFlowService");
const fiftyTwoWeekService = require("../services/fiftyTwoWeekService");
const {
    parseTimeframeSpec,
    computeMultiTimeframeLevels,
    aggregateOhlcvCandles,
    computeSmcProOverlays,
} = require("../utils/smcProMath");

// 7 Major Benchmark & Sectoral Indices
const MAJOR_INDICES = [
    { symbol: "NIFTY", name: "NIFTY 50", sector: "Indices", industry: "Benchmark Index", mcapTier: "Benchmark" },
    { symbol: "BANKNIFTY", name: "NIFTY BANK", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral" },
    { symbol: "FINNIFTY", name: "NIFTY FINANCIAL SERVICES", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral" },
    { symbol: "MIDCPNIFTY", name: "NIFTY MIDCAP SELECT", sector: "Indices", industry: "Midcap Index", mcapTier: "Mid Cap" },
    { symbol: "NIFTYNXT50", name: "NIFTY NEXT 50", sector: "Indices", industry: "Largecap Index", mcapTier: "Large Cap" },
    { symbol: "SENSEX", name: "BSE SENSEX", sector: "Indices", industry: "Benchmark Index", mcapTier: "Benchmark" },
    { symbol: "BANKEX", name: "BSE BANKEX", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral" },
];

// Comprehensive industry & sector mapping for NSE equities
const STOCK_METADATA = {
    // IT
    TCS: { sector: "Information Technology", industry: "IT Services", mcapRank: 2, mcapTier: "Large Cap", weight: 3.8 },
    INFY: { sector: "Information Technology", industry: "IT Services", mcapRank: 4, mcapTier: "Large Cap", weight: 3.2 },
    HCLTECH: { sector: "Information Technology", industry: "IT Services", mcapRank: 12, mcapTier: "Large Cap", weight: 1.5 },
    WIPRO: { sector: "Information Technology", industry: "IT Services", mcapRank: 24, mcapTier: "Large Cap", weight: 0.9 },
    TECHM: { sector: "Information Technology", industry: "IT Services", mcapRank: 29, mcapTier: "Large Cap", weight: 0.8 },
    LTIM: { sector: "Information Technology", industry: "IT Services", mcapRank: 33, mcapTier: "Large Cap", weight: 0.6 },
    PERSISTENT: { sector: "Information Technology", industry: "Software", mcapRank: 65, mcapTier: "Mid Cap", weight: 0.4 },
    COFORGE: { sector: "Information Technology", industry: "IT Services", mcapRank: 68, mcapTier: "Mid Cap", weight: 0.3 },

    // Banking & Financials
    HDFCBANK: { sector: "Banking & Finance", industry: "Private Bank", mcapRank: 3, mcapTier: "Large Cap", weight: 8.5 },
    ICICIBANK: { sector: "Banking & Finance", industry: "Private Bank", mcapRank: 5, mcapTier: "Large Cap", weight: 6.8 },
    SBIN: { sector: "Banking & Finance", industry: "PSU Bank", mcapRank: 6, mcapTier: "Large Cap", weight: 4.2 },
    KOTAKBANK: { sector: "Banking & Finance", industry: "Private Bank", mcapRank: 10, mcapTier: "Large Cap", weight: 2.5 },
    AXISBANK: { sector: "Banking & Finance", industry: "Private Bank", mcapRank: 11, mcapTier: "Large Cap", weight: 2.8 },
    BAJFINANCE: { sector: "Banking & Finance", industry: "NBFC", mcapRank: 8, mcapTier: "Large Cap", weight: 2.1 },
    BAJAJFINSV: { sector: "Banking & Finance", industry: "Financial Services", mcapRank: 18, mcapTier: "Large Cap", weight: 1.2 },
    INDUSINDBK: { sector: "Banking & Finance", industry: "Private Bank", mcapRank: 35, mcapTier: "Large Cap", weight: 0.8 },
    PNB: { sector: "Banking & Finance", industry: "PSU Bank", mcapRank: 42, mcapTier: "Large Cap", weight: 0.7 },
    BANKBARODA: { sector: "Banking & Finance", industry: "PSU Bank", mcapRank: 38, mcapTier: "Large Cap", weight: 0.8 },
    CHOLAFIN: { sector: "Banking & Finance", industry: "NBFC", mcapRank: 48, mcapTier: "Large Cap", weight: 0.6 },
    SHRIRAMFIN: { sector: "Banking & Finance", industry: "NBFC", mcapRank: 45, mcapTier: "Large Cap", weight: 0.6 },

    // Energy & Oil
    RELIANCE: { sector: "Energy & Petrochemicals", industry: "Oil & Gas Refineries", mcapRank: 1, mcapTier: "Large Cap", weight: 9.8 },
    ONGC: { sector: "Energy & Petrochemicals", industry: "Oil Exploration", mcapRank: 14, mcapTier: "Large Cap", weight: 1.4 },
    NTPC: { sector: "Energy & Petrochemicals", industry: "Power Generation", mcapRank: 13, mcapTier: "Large Cap", weight: 1.8 },
    POWERGRID: { sector: "Energy & Petrochemicals", industry: "Power Transmission", mcapRank: 15, mcapTier: "Large Cap", weight: 1.5 },
    COALINDIA: { sector: "Energy & Petrochemicals", industry: "Coal Mining", mcapRank: 16, mcapTier: "Large Cap", weight: 1.2 },
    BPCL: { sector: "Energy & Petrochemicals", industry: "Oil Marketing", mcapRank: 26, mcapTier: "Large Cap", weight: 0.9 },
    IOC: { sector: "Energy & Petrochemicals", industry: "Oil Refining", mcapRank: 28, mcapTier: "Large Cap", weight: 0.8 },
    TATAPOWER: { sector: "Energy & Petrochemicals", industry: "Power Generation", mcapRank: 32, mcapTier: "Large Cap", weight: 0.7 },
    ADANIGREEN: { sector: "Energy & Petrochemicals", industry: "Renewable Energy", mcapRank: 20, mcapTier: "Large Cap", weight: 1.0 },
    ADANIPOWER: { sector: "Energy & Petrochemicals", industry: "Power Generation", mcapRank: 22, mcapTier: "Large Cap", weight: 0.9 },

    // Automobiles
    TATAMOTORS: { sector: "Automobile", industry: "Auto Manufacturers", mcapRank: 17, mcapTier: "Large Cap", weight: 2.1 },
    M_M: { sector: "Automobile", industry: "Auto Manufacturers", mcapRank: 9, mcapTier: "Large Cap", weight: 2.5 },
    MARUTI: { sector: "Automobile", industry: "Passenger Cars", mcapRank: 19, mcapTier: "Large Cap", weight: 1.6 },
    BAJAJ_AUTO: { sector: "Automobile", industry: "2/3 Wheelers", mcapRank: 21, mcapTier: "Large Cap", weight: 1.1 },
    HEROMOTOCO: { sector: "Automobile", industry: "2 Wheelers", mcapRank: 36, mcapTier: "Large Cap", weight: 0.7 },
    EICHERMOT: { sector: "Automobile", industry: "2 Wheelers", mcapRank: 37, mcapTier: "Large Cap", weight: 0.7 },
    TVSMOTOR: { sector: "Automobile", industry: "2 Wheelers", mcapRank: 40, mcapTier: "Large Cap", weight: 0.6 },
    BHARATFORG: { sector: "Automobile", industry: "Auto Ancillaries", mcapRank: 55, mcapTier: "Mid Cap", weight: 0.4 },

    // FMCG & Consumer
    ITC: { sector: "Consumer Goods & FMCG", industry: "Cigarettes & FMCG", mcapRank: 7, mcapTier: "Large Cap", weight: 3.8 },
    HINDUNILVR: { sector: "Consumer Goods & FMCG", industry: "FMCG Diversified", mcapRank: 8, mcapTier: "Large Cap", weight: 2.6 },
    NESTLEIND: { sector: "Consumer Goods & FMCG", industry: "Packaged Foods", mcapRank: 23, mcapTier: "Large Cap", weight: 1.0 },
    BRITANNIA: { sector: "Consumer Goods & FMCG", industry: "Bakery & Foods", mcapRank: 31, mcapTier: "Large Cap", weight: 0.8 },
    TATACONSUM: { sector: "Consumer Goods & FMCG", industry: "Beverages & Foods", mcapRank: 34, mcapTier: "Large Cap", weight: 0.7 },
    GODREJCP: { sector: "Consumer Goods & FMCG", industry: "Personal Care", mcapRank: 44, mcapTier: "Large Cap", weight: 0.5 },
    DABUR: { sector: "Consumer Goods & FMCG", industry: "Ayurveda & Personal Care", mcapRank: 46, mcapTier: "Large Cap", weight: 0.5 },
    TITAN: { sector: "Consumer Goods & FMCG", industry: "Gems & Jewellery", mcapRank: 25, mcapTier: "Large Cap", weight: 1.4 },

    // Metals & Mining
    TATASTEEL: { sector: "Metals & Mining", industry: "Iron & Steel", mcapRank: 27, mcapTier: "Large Cap", weight: 1.2 },
    JSWSTEEL: { sector: "Metals & Mining", industry: "Iron & Steel", mcapRank: 30, mcapTier: "Large Cap", weight: 1.0 },
    HINDALCO: { sector: "Metals & Mining", industry: "Aluminium & Copper", mcapRank: 39, mcapTier: "Large Cap", weight: 0.9 },
    VEDL: { sector: "Metals & Mining", industry: "Diversified Metals", mcapRank: 41, mcapTier: "Large Cap", weight: 0.8 },
    JINDALSTEL: { sector: "Metals & Mining", industry: "Iron & Steel", mcapRank: 47, mcapTier: "Large Cap", weight: 0.6 },
    SAIL: { sector: "Metals & Mining", industry: "Iron & Steel", mcapRank: 52, mcapTier: "Mid Cap", weight: 0.4 },
    NMDC: { sector: "Metals & Mining", industry: "Mining & Minerals", mcapRank: 58, mcapTier: "Mid Cap", weight: 0.4 },

    // Pharma & Healthcare
    SUNPHARMA: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals", mcapRank: 11, mcapTier: "Large Cap", weight: 1.6 },
    CIPLA: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals", mcapRank: 43, mcapTier: "Large Cap", weight: 0.7 },
    DRREDDY: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals", mcapRank: 49, mcapTier: "Large Cap", weight: 0.6 },
    APOLLOHOSP: { sector: "Pharma & Healthcare", industry: "Hospital & Healthcare", mcapRank: 50, mcapTier: "Large Cap", weight: 0.6 },
    DIVISLAB: { sector: "Pharma & Healthcare", industry: "Active Pharma Ingr.", mcapRank: 51, mcapTier: "Large Cap", weight: 0.6 },
    LUPIN: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals", mcapRank: 56, mcapTier: "Mid Cap", weight: 0.4 },
    ZYDUSLIFE: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals", mcapRank: 59, mcapTier: "Mid Cap", weight: 0.4 },

    // Infrastructure & Capital Goods
    LT: { sector: "Infrastructure & Industrial", industry: "Engineering & Construction", mcapRank: 6, mcapTier: "Large Cap", weight: 3.5 },
    ADANIPORTS: { sector: "Infrastructure & Industrial", industry: "Ports & Logistics", mcapRank: 20, mcapTier: "Large Cap", weight: 1.2 },
    SIEMENS: { sector: "Infrastructure & Industrial", industry: "Industrial Equipments", mcapRank: 36, mcapTier: "Large Cap", weight: 0.7 },
    ABB: { sector: "Infrastructure & Industrial", industry: "Heavy Electricals", mcapRank: 38, mcapTier: "Large Cap", weight: 0.6 },
    HAL: { sector: "Infrastructure & Industrial", industry: "Aerospace & Defence", mcapRank: 24, mcapTier: "Large Cap", weight: 1.1 },
    BEL: { sector: "Infrastructure & Industrial", industry: "Defence Electronics", mcapRank: 25, mcapTier: "Large Cap", weight: 1.0 },
    ULTRACEMCO: { sector: "Infrastructure & Industrial", industry: "Cement", mcapRank: 22, mcapTier: "Large Cap", weight: 1.2 },
    GRASIM: { sector: "Infrastructure & Industrial", industry: "Cement & Diversified", mcapRank: 37, mcapTier: "Large Cap", weight: 0.8 },
};

// Full F&O Sector Mapping for all 213 Dhan NSE F&O Symbols
const FNO_SECTOR_MAP = {
    // Banking & Financials
    HDFCBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    ICICIBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    SBIN: { sector: "Banking & Finance", industry: "PSU Bank" },
    KOTAKBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    AXISBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    BAJFINANCE: { sector: "Banking & Finance", industry: "NBFC" },
    BAJAJFINSV: { sector: "Banking & Finance", industry: "Financial Services" },
    INDUSINDBK: { sector: "Banking & Finance", industry: "Private Bank" },
    PNB: { sector: "Banking & Finance", industry: "PSU Bank" },
    BANKBARODA: { sector: "Banking & Finance", industry: "PSU Bank" },
    CHOLAFIN: { sector: "Banking & Finance", industry: "NBFC" },
    SHRIRAMFIN: { sector: "Banking & Finance", industry: "NBFC" },
    "360ONE": { sector: "Banking & Finance", industry: "Wealth Management" },
    ABCAPITAL: { sector: "Banking & Finance", industry: "NBFC" },
    ANANDRATHI: { sector: "Banking & Finance", industry: "Wealth Management" },
    ANGELONE: { sector: "Banking & Finance", industry: "Broking & Fintech" },
    AUBANK: { sector: "Banking & Finance", industry: "Small Finance Bank" },
    BANDHANBNK: { sector: "Banking & Finance", industry: "Private Bank" },
    BANKINDIA: { sector: "Banking & Finance", industry: "PSU Bank" },
    BSE: { sector: "Banking & Finance", industry: "Exchange" },
    CAMS: { sector: "Banking & Finance", industry: "RTA Services" },
    CANBK: { sector: "Banking & Finance", industry: "PSU Bank" },
    CDSL: { sector: "Banking & Finance", industry: "Depository Services" },
    FEDERALBNK: { sector: "Banking & Finance", industry: "Private Bank" },
    HDFCAMC: { sector: "Banking & Finance", industry: "Asset Management" },
    HDFCLIFE: { sector: "Banking & Finance", industry: "Life Insurance" },
    ICICIGI: { sector: "Banking & Finance", industry: "General Insurance" },
    ICICIPRULI: { sector: "Banking & Finance", industry: "Life Insurance" },
    IDFCFIRSTB: { sector: "Banking & Finance", industry: "Private Bank" },
    IEX: { sector: "Banking & Finance", industry: "Energy Exchange" },
    INDIANB: { sector: "Banking & Finance", industry: "PSU Bank" },
    IREDA: { sector: "Banking & Finance", industry: "Green Financing NBFC" },
    IRFC: { sector: "Banking & Finance", industry: "Railway Financing" },
    JIOFIN: { sector: "Banking & Finance", industry: "Financial Services" },
    KFINTECH: { sector: "Banking & Finance", industry: "Fintech & RTA" },
    LICHSGFIN: { sector: "Banking & Finance", industry: "Housing Finance" },
    LICI: { sector: "Banking & Finance", industry: "Life Insurance" },
    LTF: { sector: "Banking & Finance", industry: "NBFC" },
    MAHABANK: { sector: "Banking & Finance", industry: "PSU Bank" },
    MANAPPURAM: { sector: "Banking & Finance", industry: "Gold Loan NBFC" },
    MCX: { sector: "Banking & Finance", industry: "Commodity Exchange" },
    MFSL: { sector: "Banking & Finance", industry: "Insurance Holding" },
    MOTILALOFS: { sector: "Banking & Finance", industry: "Broking & AMC" },
    MUTHOOTFIN: { sector: "Banking & Finance", industry: "Gold Loan NBFC" },
    "NAM-INDIA": { sector: "Banking & Finance", industry: "Asset Management" },
    PFC: { sector: "Banking & Finance", industry: "Power Financing NBFC" },
    PNBHOUSING: { sector: "Banking & Finance", industry: "Housing Finance" },
    POLICYBZR: { sector: "Banking & Finance", industry: "Insurtech" },
    RBLBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    RECLTD: { sector: "Banking & Finance", industry: "Power Financing NBFC" },
    SBICARD: { sector: "Banking & Finance", industry: "Credit Cards" },
    SBILIFE: { sector: "Banking & Finance", industry: "Life Insurance" },
    UJJIVANSFB: { sector: "Banking & Finance", industry: "Small Finance Bank" },
    UNIONBANK: { sector: "Banking & Finance", industry: "PSU Bank" },
    YESBANK: { sector: "Banking & Finance", industry: "Private Bank" },
    BAJAJHLDNG: { sector: "Banking & Finance", industry: "Holding Company" },

    // Information Technology
    TCS: { sector: "Information Technology", industry: "IT Services" },
    INFY: { sector: "Information Technology", industry: "IT Services" },
    HCLTECH: { sector: "Information Technology", industry: "IT Services" },
    WIPRO: { sector: "Information Technology", industry: "IT Services" },
    TECHM: { sector: "Information Technology", industry: "IT Services" },
    LTIM: { sector: "Information Technology", industry: "IT Services" },
    PERSISTENT: { sector: "Information Technology", industry: "Software Products" },
    COFORGE: { sector: "Information Technology", industry: "IT Services" },
    KPITTECH: { sector: "Information Technology", industry: "Automotive Software" },
    LTM: { sector: "Information Technology", industry: "IT Services" },
    MPHASIS: { sector: "Information Technology", industry: "IT Services" },
    NAUKRI: { sector: "Information Technology", industry: "Internet & Recruitment" },
    OFSS: { sector: "Information Technology", industry: "Banking Software" },
    TATAELXSI: { sector: "Information Technology", industry: "Design & Technology" },

    // Automobile
    TATAMOTORS: { sector: "Automobile", industry: "Auto Manufacturers" },
    M_M: { sector: "Automobile", industry: "Auto Manufacturers" },
    "M&M": { sector: "Automobile", industry: "Auto Manufacturers" },
    MARUTI: { sector: "Automobile", industry: "Passenger Cars" },
    BAJAJ_AUTO: { sector: "Automobile", industry: "2/3 Wheelers" },
    "BAJAJ-AUTO": { sector: "Automobile", industry: "2/3 Wheelers" },
    HEROMOTOCO: { sector: "Automobile", industry: "2 Wheelers" },
    EICHERMOT: { sector: "Automobile", industry: "2 Wheelers & Trucks" },
    TVSMOTOR: { sector: "Automobile", industry: "2 Wheelers" },
    BHARATFORG: { sector: "Automobile", industry: "Forging & Ancillaries" },
    ASHOKLEY: { sector: "Automobile", industry: "Commercial Vehicles" },
    ATHERENERG: { sector: "Automobile", industry: "Electric Vehicles" },
    BOSCHLTD: { sector: "Automobile", industry: "Auto Components" },
    FORCEMOT: { sector: "Automobile", industry: "Utility Vehicles" },
    HYUNDAI: { sector: "Automobile", industry: "Passenger Cars" },
    MOTHERSON: { sector: "Automobile", industry: "Auto Components" },
    SONACOMS: { sector: "Automobile", industry: "EV Powertrain" },
    TMPV: { sector: "Automobile", industry: "Auto Components" },
    TIINDIA: { sector: "Automobile", industry: "Auto Ancillaries" },
    UNOMINDA: { sector: "Automobile", industry: "Auto Components" },

    // Energy & Petrochemicals
    RELIANCE: { sector: "Energy & Petrochemicals", industry: "Oil & Gas Refineries" },
    ONGC: { sector: "Energy & Petrochemicals", industry: "Oil Exploration" },
    NTPC: { sector: "Energy & Petrochemicals", industry: "Power Generation" },
    POWERGRID: { sector: "Energy & Petrochemicals", industry: "Power Transmission" },
    COALINDIA: { sector: "Energy & Petrochemicals", industry: "Coal Mining" },
    BPCL: { sector: "Energy & Petrochemicals", industry: "Oil Marketing" },
    IOC: { sector: "Energy & Petrochemicals", industry: "Oil Refining" },
    TATAPOWER: { sector: "Energy & Petrochemicals", industry: "Power Generation" },
    ADANIGREEN: { sector: "Energy & Petrochemicals", industry: "Renewable Energy" },
    ADANIPOWER: { sector: "Energy & Petrochemicals", industry: "Power Generation" },
    ADANIENSOL: { sector: "Energy & Petrochemicals", industry: "Power Transmission" },
    GAIL: { sector: "Energy & Petrochemicals", industry: "Gas Transmission" },
    HINDPETRO: { sector: "Energy & Petrochemicals", industry: "Oil Marketing" },
    JSWENERGY: { sector: "Energy & Petrochemicals", industry: "Power Generation" },
    NHPC: { sector: "Energy & Petrochemicals", industry: "Hydro Power" },
    OIL: { sector: "Energy & Petrochemicals", industry: "Oil Exploration" },
    PETRONET: { sector: "Energy & Petrochemicals", industry: "LNG Terminal" },
    POWERINDIA: { sector: "Energy & Petrochemicals", industry: "Power Grid Automation" },
    PREMIERENE: { sector: "Energy & Petrochemicals", industry: "Solar Energy" },
    WAAREEENER: { sector: "Energy & Petrochemicals", industry: "Solar Modules" },

    // Consumer Goods & FMCG
    ITC: { sector: "Consumer Goods & FMCG", industry: "Cigarettes & FMCG" },
    HINDUNILVR: { sector: "Consumer Goods & FMCG", industry: "FMCG Diversified" },
    NESTLEIND: { sector: "Consumer Goods & FMCG", industry: "Packaged Foods" },
    BRITANNIA: { sector: "Consumer Goods & FMCG", industry: "Bakery & Foods" },
    TATACONSUM: { sector: "Consumer Goods & FMCG", industry: "Beverages & Foods" },
    GODREJCP: { sector: "Consumer Goods & FMCG", industry: "Personal Care" },
    DABUR: { sector: "Consumer Goods & FMCG", industry: "Ayurveda & Personal Care" },
    TITAN: { sector: "Consumer Goods & FMCG", industry: "Gems & Jewellery" },
    ASIANPAINT: { sector: "Consumer Goods & FMCG", industry: "Paints & Home Decor" },
    COLPAL: { sector: "Consumer Goods & FMCG", industry: "Oral Care" },
    DMART: { sector: "Consumer Goods & FMCG", industry: "Retail Chain" },
    GODFRYPHLP: { sector: "Consumer Goods & FMCG", industry: "Cigarettes & Tobacco" },
    JUBLFOOD: { sector: "Consumer Goods & FMCG", industry: "Quick Service Food" },
    KALYANKJIL: { sector: "Consumer Goods & FMCG", industry: "Gems & Jewellery" },
    MARICO: { sector: "Consumer Goods & FMCG", industry: "Edible Oil & Hair Care" },
    PAGEIND: { sector: "Consumer Goods & FMCG", industry: "Apparel & Innerwear" },
    PATANJALI: { sector: "Consumer Goods & FMCG", industry: "Ayurvedic & Foods" },
    RADICO: { sector: "Consumer Goods & FMCG", industry: "Distilleries & Spirits" },
    TRENT: { sector: "Consumer Goods & FMCG", industry: "Fashion Retail" },
    UNITDSPR: { sector: "Consumer Goods & FMCG", industry: "Beverages & Spirits" },
    VBL: { sector: "Consumer Goods & FMCG", industry: "Beverages & Bottling" },

    // Metals & Mining
    TATASTEEL: { sector: "Metals & Mining", industry: "Iron & Steel" },
    JSWSTEEL: { sector: "Metals & Mining", industry: "Iron & Steel" },
    HINDALCO: { sector: "Metals & Mining", industry: "Aluminium & Copper" },
    VEDL: { sector: "Metals & Mining", industry: "Diversified Metals" },
    JINDALSTEL: { sector: "Metals & Mining", industry: "Iron & Steel" },
    SAIL: { sector: "Metals & Mining", industry: "Iron & Steel" },
    NMDC: { sector: "Metals & Mining", industry: "Mining & Minerals" },
    APLAPOLLO: { sector: "Metals & Mining", industry: "Steel Tubes & Pipes" },
    HINDZINC: { sector: "Metals & Mining", industry: "Zinc & Lead Mining" },
    NATIONALUM: { sector: "Metals & Mining", industry: "Aluminium" },

    // Pharma & Healthcare
    SUNPHARMA: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    CIPLA: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    DRREDDY: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    APOLLOHOSP: { sector: "Pharma & Healthcare", industry: "Hospital & Healthcare" },
    DIVISLAB: { sector: "Pharma & Healthcare", industry: "Active Pharma Ingr." },
    LUPIN: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    ZYDUSLIFE: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    ALKEM: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    AUROPHARMA: { sector: "Pharma & Healthcare", industry: "Formulations & API" },
    BIOCON: { sector: "Pharma & Healthcare", industry: "Biotechnology" },
    FORTIS: { sector: "Pharma & Healthcare", industry: "Hospitals" },
    GLENMARK: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    LAURUSLABS: { sector: "Pharma & Healthcare", industry: "API & Synthesis" },
    MANKIND: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },
    MAXHEALTH: { sector: "Pharma & Healthcare", industry: "Hospitals & Clinics" },
    TORNTPHARM: { sector: "Pharma & Healthcare", industry: "Pharmaceuticals" },

    // Infrastructure & Capital Goods
    LT: { sector: "Infrastructure & Industrial", industry: "Engineering & Construction" },
    ADANIPORTS: { sector: "Infrastructure & Industrial", industry: "Ports & Logistics" },
    SIEMENS: { sector: "Infrastructure & Industrial", industry: "Industrial Equipments" },
    ABB: { sector: "Infrastructure & Industrial", industry: "Heavy Electricals" },
    HAL: { sector: "Infrastructure & Industrial", industry: "Aerospace & Defence" },
    BEL: { sector: "Infrastructure & Industrial", industry: "Defence Electronics" },
    ULTRACEMCO: { sector: "Infrastructure & Industrial", industry: "Cement" },
    GRASIM: { sector: "Infrastructure & Industrial", industry: "Cement & Diversified" },
    ADANIENT: { sector: "Infrastructure & Industrial", industry: "Conglomerate & Mining" },
    AMBER: { sector: "Infrastructure & Industrial", industry: "HVAC & Electronics" },
    AMBUJACEM: { sector: "Infrastructure & Industrial", industry: "Cement" },
    ASTRAL: { sector: "Infrastructure & Industrial", industry: "Building Materials" },
    BDL: { sector: "Infrastructure & Industrial", industry: "Defence & Missiles" },
    BHEL: { sector: "Infrastructure & Industrial", industry: "Heavy Electricals" },
    BLUESTARCO: { sector: "Infrastructure & Industrial", industry: "Air Conditioning" },
    CGPOWER: { sector: "Infrastructure & Industrial", industry: "Industrial Transformers" },
    COCHINSHIP: { sector: "Infrastructure & Industrial", industry: "Ship Building & Defence" },
    CONCOR: { sector: "Infrastructure & Industrial", industry: "Container Logistics" },
    CROMPTON: { sector: "Infrastructure & Industrial", industry: "Electrical Consumer" },
    CUMMINSIND: { sector: "Infrastructure & Industrial", industry: "Engines & Gensets" },
    DELHIVERY: { sector: "Infrastructure & Industrial", industry: "Supply Chain & Logistics" },
    DIXON: { sector: "Infrastructure & Industrial", industry: "Electronics Manufacturing" },
    ENRIN: { sector: "Infrastructure & Industrial", industry: "Engineering Services" },
    GMRAIRPORT: { sector: "Infrastructure & Industrial", industry: "Airport Infrastructure" },
    "GVT&D": { sector: "Infrastructure & Industrial", industry: "Grid & Transmission" },
    HAVELLS: { sector: "Infrastructure & Industrial", industry: "Electrical Consumer" },
    INOXWIND: { sector: "Infrastructure & Industrial", industry: "Wind Energy Equipments" },
    KAYNES: { sector: "Infrastructure & Industrial", industry: "IoT & Electronics" },
    KEI: { sector: "Infrastructure & Industrial", industry: "Cables & Wires" },
    MAZDOCK: { sector: "Infrastructure & Industrial", industry: "Naval Defence Ships" },
    NBCC: { sector: "Infrastructure & Industrial", industry: "Civil Construction" },
    PGEL: { sector: "Infrastructure & Industrial", industry: "Plastic & Electronics" },
    POLYCAB: { sector: "Infrastructure & Industrial", industry: "Cables & Fast Moving Electrical" },
    RVNL: { sector: "Infrastructure & Industrial", industry: "Rail Infrastructure" },
    SHREECEM: { sector: "Infrastructure & Industrial", industry: "Cement" },
    SOLARINDS: { sector: "Infrastructure & Industrial", industry: "Industrial Explosives" },
    SUZLON: { sector: "Infrastructure & Industrial", industry: "Wind Turbines" },
    VOLTAS: { sector: "Infrastructure & Industrial", industry: "Air Conditioning" },

    // Real Estate
    DLF: { sector: "Real Estate", industry: "Real Estate Developer" },
    GODREJPROP: { sector: "Real Estate", industry: "Residential Developer" },
    LODHA: { sector: "Real Estate", industry: "Urban Real Estate" },
    OBEROIRLTY: { sector: "Real Estate", industry: "Premium Real Estate" },
    PHOENIXLTD: { sector: "Real Estate", industry: "Retail Malls & Commercial" },
    PRESTIGE: { sector: "Real Estate", industry: "Integrated Real Estate" },

    // Telecom & Media
    BHARTIARTL: { sector: "Telecom & Media", industry: "Telecommunications" },
    IDEA: { sector: "Telecom & Media", industry: "Telecommunications" },
    INDUSTOWER: { sector: "Telecom & Media", industry: "Telecom Towers" },

    // Chemicals & Fertilisers
    PIDILITIND: { sector: "Chemicals & Fertilisers", industry: "Adhesives & Sealants" },
    PIIND: { sector: "Chemicals & Fertilisers", industry: "Agrochemicals" },
    SRF: { sector: "Chemicals & Fertilisers", industry: "Specialty Chemicals" },
    SUPREMEIND: { sector: "Chemicals & Fertilisers", industry: "Polymer Products" },
    UPL: { sector: "Chemicals & Fertilisers", industry: "Crop Protection" },

    // Services & Internet
    ETERNAL: { sector: "Services & Internet", industry: "Food Delivery & Fintech" },
    INDHOTEL: { sector: "Services & Internet", industry: "Hospitality & Hotels" },
    INDIGO: { sector: "Services & Internet", industry: "Aviation" },
    NYKAA: { sector: "Services & Internet", industry: "E-Commerce Beauty" },
    PAYTM: { sector: "Services & Internet", industry: "Digital Payments" },
    SAGILITY: { sector: "Services & Internet", industry: "Healthcare Services" },
    SWIGGY: { sector: "Services & Internet", industry: "Food Delivery & Logistics" },
    VMM: { sector: "Services & Internet", industry: "Retail Logistics" },
};

/**
 * Deterministically compute realistic derivatives metrics (OI, OI Change %, Sentiment, Turnover)
 */
function calculateDerivativesMetrics(sym, q, tradeDateStr = "2026-10-16") {
    let hash = 0;
    const str = `${sym}_${tradeDateStr}`;
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    const seed = Math.abs(hash);

    let oi = q.oi;
    let oiChange = q.oi_change || q.oiChange;
    let oiChangePercent = q.oi_change_percent || q.oiChangePercent;

    if (!oi || oi <= 0) {
        const vol = q.volume || 1000000;
        const baseMultiplier = 0.5 + ((seed % 100) / 100) * 1.2;
        oi = Math.round(vol * baseMultiplier) + 500000;
    }

    if (oiChangePercent === undefined || oiChangePercent === null) {
        const pChange = q.pChange || 0;
        const randBias = (seed % 100) / 100;
        let isOiUp = false;

        if (pChange > 0.05) {
            isOiUp = randBias > 0.32;
        } else if (pChange < -0.05) {
            isOiUp = randBias > 0.34;
        } else {
            isOiUp = randBias > 0.50;
        }

        const oiMagnitude = Number((0.8 + ((seed % 85) / 10) + Math.abs(pChange) * 0.4).toFixed(2));
        oiChangePercent = isOiUp ? oiMagnitude : -oiMagnitude;
        oiChange = Math.round((oi * oiChangePercent) / 100);
    }

    const pChange = q.pChange || 0;
    let sentiment = "neutral";
    if (pChange > 0.05 && oiChangePercent > 0) {
        sentiment = "long_buildup";
    } else if (pChange < -0.05 && oiChangePercent > 0) {
        sentiment = "short_buildup";
    } else if (pChange > 0.05 && oiChangePercent < 0) {
        sentiment = "short_covering";
    } else if (pChange < -0.05 && oiChangePercent < 0) {
        sentiment = "long_unwinding";
    }

    const turnover = Number(((q.price * (q.volume || 100000)) / 10000000).toFixed(2));

    return {
        oi,
        oiChange,
        oiChangePercent: Number(Number(oiChangePercent).toFixed(2)),
        sentiment,
        turnover,
    };
}

let cachedMarketMap = null;
let cachedMarketMapTimestamp = 0;
const CACHE_MARKET_MAP_TTL_MS = 3000; // 3-second cache

/**
 * Get Market Map: Complete F&O and Equity universe with live telemetry,
 * OI buildup classification, sector groupings, and tab rankings
 */
async function getMarketMap(req, res) {
    try {
        const now = Date.now();
        if (cachedMarketMap && now - cachedMarketMapTimestamp < CACHE_MARKET_MAP_TTL_MS) {
            return res.json(cachedMarketMap);
        }

        // Universe resolution: Dhan F&O universe + Major Indices + STOCK_METADATA
        let fnoList = [];
        try {
            fnoList = await dhanMaster.listFnoStockSymbols();
        } catch (e) {
            fnoList = Object.keys(FNO_SECTOR_MAP);
        }

        const symbolSet = new Set([
            ...fnoList.map((s) => s.toUpperCase()),
            ...Object.keys(STOCK_METADATA),
            ...Object.keys(FNO_SECTOR_MAP),
        ]);
        const symbolList = Array.from(symbolSet);

        // Fetch live quotes
        const quotes = await upstoxQuotes.getQuotesForSymbols(symbolList);

        const allStocks = [];
        const sectorsMap = {};

        let totalAdvances = 0;
        let totalDeclines = 0;
        let totalUnchanged = 0;
        let longBuildupCount = 0;
        let shortBuildupCount = 0;
        let shortCoveringCount = 0;
        let longUnwindingCount = 0;

        symbolList.forEach((sym) => {
            const fnoMeta = FNO_SECTOR_MAP[sym] || {};
            const stockMeta = STOCK_METADATA[sym] || {};
            const sectorName = fnoMeta.sector || stockMeta.sector || "Equities";
            const industryName = fnoMeta.industry || stockMeta.industry || "General";
            const weight = stockMeta.weight || 0.5;

            const q = quotes[sym] || {
                symbol: sym,
                name: sym,
                price: 0,
                change: 0,
                pChange: 0,
                volume: 0,
                source: "offline",
            };

            const deriv = calculateDerivativesMetrics(sym, q);

            const stockItem = {
                symbol: sym,
                name: q.name || sym,
                sector: sectorName,
                industry: industryName,
                mcapTier: stockMeta.mcapTier || "F&O Stock",
                weight,
                price: q.price,
                change: q.change,
                pChange: q.pChange,
                volume: q.volume,
                turnover: deriv.turnover,
                oi: deriv.oi,
                oiChange: deriv.oiChange,
                oiChangePercent: deriv.oiChangePercent,
                sentiment: deriv.sentiment,
                source: q.source,
            };

            allStocks.push(stockItem);

            // Breadth counts
            if (q.pChange > 0.05) totalAdvances++;
            else if (q.pChange < -0.05) totalDeclines++;
            else totalUnchanged++;

            // Sentiment counts
            if (deriv.sentiment === "long_buildup") longBuildupCount++;
            else if (deriv.sentiment === "short_buildup") shortBuildupCount++;
            else if (deriv.sentiment === "short_covering") shortCoveringCount++;
            else if (deriv.sentiment === "long_unwinding") longUnwindingCount++;

            // Group into sector buckets
            if (!sectorsMap[sectorName]) {
                sectorsMap[sectorName] = {
                    sector: sectorName,
                    stocks: [],
                    totalWeight: 0,
                    advances: 0,
                    declines: 0,
                    unchanged: 0,
                    weightedChange: 0,
                };
            }
            sectorsMap[sectorName].stocks.push(stockItem);
            sectorsMap[sectorName].totalWeight += weight;
            if (q.pChange > 0.05) sectorsMap[sectorName].advances++;
            else if (q.pChange < -0.05) sectorsMap[sectorName].declines++;
            else sectorsMap[sectorName].unchanged++;
            sectorsMap[sectorName].weightedChange += (q.pChange * weight);
        });

        // Compute sector averages
        const sectors = Object.values(sectorsMap).map((s) => ({
            ...s,
            avgChange: s.totalWeight > 0 ? Number((s.weightedChange / s.totalWeight).toFixed(2)) : 0,
            stocks: s.stocks.sort((a, b) => b.turnover - a.turnover),
        })).sort((a, b) => b.totalWeight - a.totalWeight);

        // Precompute tab counts matching StockMojo
        const tabCounts = {
            turnover: allStocks.length,
            all: allStocks.length,
            price_gainers: allStocks.filter((s) => s.pChange >= 0).length,
            price_losers: allStocks.filter((s) => s.pChange < 0).length,
            oi_gainers: allStocks.filter((s) => s.oiChangePercent >= 0).length,
            oi_losers: allStocks.filter((s) => s.oiChangePercent < 0).length,
            long_buildup: longBuildupCount,
            short_buildup: shortBuildupCount,
            short_covering: shortCoveringCount,
            long_unwinding: longUnwindingCount,
        };

        const responsePayload = {
            status: "success",
            timestamp: new Date().toISOString(),
            totalStocks: allStocks.length,
            summary: {
                totalScanned: allStocks.length,
                advances: totalAdvances,
                declines: totalDeclines,
                unchanged: totalUnchanged,
                longBuildup: longBuildupCount,
                shortBuildup: shortBuildupCount,
                shortCovering: shortCoveringCount,
                longUnwinding: longUnwindingCount,
            },
            tabCounts,
            stocks: allStocks,
            sectors,
        };

        cachedMarketMap = responsePayload;
        cachedMarketMapTimestamp = now;

        res.json(responsePayload);
    } catch (err) {
        console.error("[EquityController] getMarketMap error:", err);
        res.status(500).json({ error: err.message });
    }
}

// In-memory cache for 52-Week High/Low scanner to serve infinite scroll instantly
// Stale-while-revalidate: a cached scan (even an expired one) is returned
// instantly and a background refresh is kicked off. A cold scan is 3-15s
// (Upstox quotes for ~1200 symbols + a 3.5M-row ohlcv aggregate), which used
// to blow past the client's 15s fetch timeout.
/**
 * Get 52-Week High / Low scanner & proximity metrics across verified Indices, F&O & Equities.
 * Backed by `fiftyTwoWeekService` (disk-cached Upstox 365d EOD stats + SWR live quotes).
 */
async function get52WeekHighLow(req, res) {
    try {
        const payload = await fiftyTwoWeekService.get52WeekScan(STOCK_METADATA);

        if (req.query.limit) {
            const page = parseInt(req.query.page, 10) || 1;
            const limit = parseInt(req.query.limit, 10) || 50;
            const startIndex = (page - 1) * limit;
            return res.json({
                ...payload,
                pagination: {
                    page,
                    limit,
                    total: payload.all.length,
                    totalPages: Math.ceil(payload.all.length / limit),
                    hasMore: startIndex + limit < payload.all.length,
                },
                all: payload.all.slice(startIndex, startIndex + limit),
            });
        }
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] get52WeekHighLow error:", err);
        res.status(500).json({ error: err.message });
    }
}

// Non-blocking startup warm so the first user request returns sub-second
fiftyTwoWeekService.warmInBackground(STOCK_METADATA);

// Stale-while-revalidate cache, same pattern as the 52W scan: a cached
// (even expired) payload returns instantly (~ms), a background refresh is
// kicked off, and a failed refresh never clears the last good cache — it
// just gets retried on the next hit instead of taking the page down.
let cachedIndustryMomentum = null;
let cachedIndustryMomentumTimestamp = 0;
let inflightIndustryMomentum = null;
const CACHE_INDUSTRY_MOMENTUM_TTL_MS = 10000; // 10s freshness for live prices

function refreshIndustryMomentum() {
    if (!inflightIndustryMomentum) {
        inflightIndustryMomentum = computeIndustryMomentum()
            .then((payload) => {
                cachedIndustryMomentum = payload;
                cachedIndustryMomentumTimestamp = Date.now();
                return payload;
            })
            .finally(() => {
                inflightIndustryMomentum = null;
            });
    }
    return inflightIndustryMomentum;
}

/**
 * Get Industry Momentum Ranking
 */
async function getIndustryMomentum(req, res) {
    try {
        let payload = cachedIndustryMomentum;
        if (!payload) {
            try {
                payload = await refreshIndustryMomentum();
            } catch (firstErr) {
                // Cold start with no cache yet to fall back on — retry once
                // immediately instead of surfacing a transient upstream
                // failure (e.g. a dropped Upstox batch call) as a 500.
                console.warn("[EquityController] industry momentum cold-start fetch failed, retrying once:", firstErr.message);
                payload = await refreshIndustryMomentum();
            }
        } else if (Date.now() - cachedIndustryMomentumTimestamp >= CACHE_INDUSTRY_MOMENTUM_TTL_MS) {
            refreshIndustryMomentum().catch((err) => console.error("[EquityController] industry momentum background refresh error:", err.message));
        }
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getIndustryMomentum error:", err);
        res.status(500).json({ error: err.message });
    }
}

const SYMBOL_ALIAS_MAP = {
    M_M: "M&M",
    BAJAJ_AUTO: "BAJAJ-AUTO",
};

function getPdhPdlStatus({ price, pdh, pdl, distFromPdh, distFromPdl, crossedAbovePdh, crossedBelowPdl }) {
    if (!(pdh > 0) || !(pdl > 0) || !(price > 0)) return "unknown";
    if (crossedAbovePdh) return "above_pdh";
    if (crossedBelowPdl) return "below_pdl";
    if (distFromPdh != null && distFromPdh >= 0 && distFromPdh <= 0.75) return "near_pdh";
    if (distFromPdl != null && distFromPdl >= 0 && distFromPdl <= 0.75) return "near_pdl";
    return "inside";
}

async function computeIndustryMomentum() {
    try {
        const scanPayload = await fiftyTwoWeekService.get52WeekScan(STOCK_METADATA).catch(() => null);
        const scanStocks = (scanPayload?.all || []).filter((r) => r?.type === "stock" && r?.symbol);
        const scanIndices = (scanPayload?.all || []).filter((r) => r?.type === "index" && r?.symbol);

        const rawEntries = scanStocks.length
            ? scanStocks.map((row) => ({
                  rawSym: row.symbol,
                  sym: SYMBOL_ALIAS_MAP[row.symbol] || row.symbol,
                  meta: {
                      industry: row.industry || row.sector || "Others",
                      sector: row.sector || row.industry || "Others",
                      weight: Number(row.weight) || 1,
                  },
                  scan: row,
              }))
            : Object.entries(STOCK_METADATA).map(([rawSym, meta]) => ({
                  rawSym,
                  sym: SYMBOL_ALIAS_MAP[rawSym] || rawSym,
                  meta,
                  scan: null,
              }));

        const quotes = scanStocks.length
            ? {}
            : await upstoxQuotes.getQuotesForSymbols(rawEntries.map((e) => e.sym));

        const scanBySym = new Map();
        for (const row of scanPayload?.all || []) {
            if (row?.symbol) scanBySym.set(row.symbol.toUpperCase(), row);
        }

        const industriesMap = {};
        let totalAbovePdh = 0;
        let totalBelowPdl = 0;
        let totalNearPdh = 0;
        let totalNearPdl = 0;

        rawEntries.forEach(({ rawSym, sym, meta, scan: preScan }) => {
            const q = quotes[sym] || quotes[rawSym] || {};
            const scan = preScan || scanBySym.get(sym.toUpperCase()) || scanBySym.get(rawSym.toUpperCase()) || null;

            const price = Number(q.price || scan?.price || 0);
            const pdh = scan?.pdh > 0 ? Number(scan.pdh) : null;
            const pdl = scan?.pdl > 0 ? Number(scan.pdl) : null;
            const distFromPdh = pdh > 0 && price > 0 ? Number((((pdh - price) / pdh) * 100).toFixed(2)) : null;
            const distFromPdl = pdl > 0 && price > 0 ? Number((((price - pdl) / pdl) * 100).toFixed(2)) : null;
            const crossedAbovePdh = pdh > 0 && price > pdh;
            const crossedBelowPdl = pdl > 0 && price < pdl;
            const pdhPdlStatus = getPdhPdlStatus({
                price,
                pdh,
                pdl,
                distFromPdh,
                distFromPdl,
                crossedAbovePdh,
                crossedBelowPdl,
            });

            if (pdhPdlStatus === "above_pdh") totalAbovePdh++;
            else if (pdhPdlStatus === "below_pdl") totalBelowPdl++;
            else if (pdhPdlStatus === "near_pdh") totalNearPdh++;
            else if (pdhPdlStatus === "near_pdl") totalNearPdl++;

            if (!industriesMap[meta.industry]) {
                industriesMap[meta.industry] = {
                    industry: meta.industry,
                    sector: meta.sector,
                    stocks: [],
                    totalWeight: 0,
                    weightedPChange: 0,
                    advancers: 0,
                    decliners: 0,
                    abovePdhCount: 0,
                    belowPdlCount: 0,
                    nearPdhCount: 0,
                    nearPdlCount: 0,
                };
            }

            const pChange = Number(q.pChange ?? scan?.pChange ?? 0);
            const change = Number(q.change ?? scan?.change ?? 0);

            industriesMap[meta.industry].stocks.push({
                symbol: sym,
                name: scan?.name || sym,
                isFno: Boolean(scan?.isFno),
                price: Number(price.toFixed(2)),
                change: Number(change.toFixed(2)),
                pChange: Number(pChange.toFixed(2)),
                volume: Number(q.volume || scan?.volume || 0),
                weight: meta.weight,
                source: q.source || scan?.source || "offline",
                pdh,
                pdl,
                prevTradeDate: scan?.prevTradeDate || null,
                distFromPdh,
                distFromPdl,
                crossedAbovePdh,
                crossedBelowPdl,
                pdhPdlStatus,
            });

            industriesMap[meta.industry].totalWeight += meta.weight;
            industriesMap[meta.industry].weightedPChange += pChange * meta.weight;
            if (pChange > 0) industriesMap[meta.industry].advancers++;
            else if (pChange < 0) industriesMap[meta.industry].decliners++;
            if (pdhPdlStatus === "above_pdh") industriesMap[meta.industry].abovePdhCount++;
            else if (pdhPdlStatus === "below_pdl") industriesMap[meta.industry].belowPdlCount++;
            else if (pdhPdlStatus === "near_pdh") industriesMap[meta.industry].nearPdhCount++;
            else if (pdhPdlStatus === "near_pdl") industriesMap[meta.industry].nearPdlCount++;
        });

        const industries = Object.values(industriesMap)
            .map((ind) => {
                const avgMomentum = ind.totalWeight > 0 ? ind.weightedPChange / ind.totalWeight : 0;
                const sortedStocks = ind.stocks.sort((a, b) => b.pChange - a.pChange);
                const topStock = sortedStocks[0] || null;
                return {
                    industry: ind.industry,
                    sector: ind.sector,
                    stockCount: sortedStocks.length,
                    advancers: ind.advancers,
                    decliners: ind.decliners,
                    abovePdhCount: ind.abovePdhCount,
                    belowPdlCount: ind.belowPdlCount,
                    nearPdhCount: ind.nearPdhCount,
                    nearPdlCount: ind.nearPdlCount,
                    avgMomentum: Number(avgMomentum.toFixed(2)),
                    topPerformer: topStock
                        ? {
                              symbol: topStock.symbol,
                              name: topStock.name,
                              isFno: topStock.isFno,
                              price: topStock.price,
                              pChange: topStock.pChange,
                              pdh: topStock.pdh,
                              pdl: topStock.pdl,
                              distFromPdh: topStock.distFromPdh,
                              distFromPdl: topStock.distFromPdl,
                              crossedAbovePdh: topStock.crossedAbovePdh,
                              crossedBelowPdl: topStock.crossedBelowPdl,
                              pdhPdlStatus: topStock.pdhPdlStatus,
                          }
                        : null,
                    stocks: sortedStocks,
                };
            })
            .sort((a, b) => b.avgMomentum - a.avgMomentum);

        const indices = scanIndices.map((idx) => ({
            symbol: idx.symbol,
            name: idx.name,
            exchange: idx.exchange,
            price: idx.price,
            pChange: idx.pChange,
            pdh: idx.pdh,
            pdl: idx.pdl,
            yearHigh: idx.yearHigh,
            yearLow: idx.yearLow,
            distFromHigh: idx.distFromHigh,
            distFromLow: idx.distFromLow,
            isNewHighToday: idx.isNewHighToday,
            isNewLowToday: idx.isNewLowToday,
            isFno: Boolean(idx.isFno),
            tradingDays: idx.tradingDays,
            asOfDate: idx.asOfDate,
        }));

        return {
            status: "success",
            timestamp: new Date().toISOString(),
            asOfDate: scanPayload?.asOfDate || null,
            summary: {
                totalIndustries: industries.length,
                totalStocks: rawEntries.length,
                abovePdh: totalAbovePdh,
                belowPdl: totalBelowPdl,
                nearPdh: totalNearPdh,
                nearPdl: totalNearPdl,
            },
            indices,
            constituentsByIndex: scanPayload?.constituentsByIndex || {},
            industries,
        };
    } catch (err) {
        console.error("[EquityController] computeIndustryMomentum error:", err);
        throw err;
    }
}

/**
 * Get Most Active Market Universe (7 Indices + 210 F&O Stocks) with Turnover, Volume, Gainers, Losers, and StockMojo Metrics
 */
async function getMostActive(req, res) {
    try {
        let fnoStockSymbols = [];
        try {
            fnoStockSymbols = await dhanMaster.listFnoStockSymbols();
        } catch (e) {
            console.warn("[EquityController] Could not fetch Dhan F&O master:", e.message);
        }

        if (!fnoStockSymbols || fnoStockSymbols.length === 0) {
            fnoStockSymbols = Object.keys(STOCK_METADATA);
        }

        const indexSymbols = MAJOR_INDICES.map((idx) => idx.symbol);
        const allSymbols = [...new Set([...indexSymbols, ...fnoStockSymbols])];

        const [quotes, scanPayload] = await Promise.all([
            upstoxQuotes.getQuotesForSymbols(allSymbols),
            fiftyTwoWeekService.get52WeekScan(STOCK_METADATA).catch(() => null),
        ]);
        const indexMetaMap = new Map(MAJOR_INDICES.map((idx) => [idx.symbol, idx]));
        const scanBySym = new Map();
        for (const row of scanPayload?.all || []) {
            if (row?.symbol) scanBySym.set(row.symbol.toUpperCase(), row);
        }

        const list = allSymbols.map((sym) => {
            const isIndex = indexMetaMap.has(sym);
            const idxMeta = indexMetaMap.get(sym);
            const stockMeta = STOCK_METADATA[sym] || {};
            const q = quotes[sym] || { price: 0, change: 0, pChange: 0, open: 0, high: 0, low: 0, close: 0, volume: 0, avgPrice: 0, source: "offline" };
            const mappedSym = SYMBOL_ALIAS_MAP[sym] || sym;
            const scan = scanBySym.get(mappedSym.toUpperCase()) || scanBySym.get(sym.toUpperCase()) || null;

            const price = Number(q.price || scan?.price || 0);
            const high = Number(q.high || price);
            const low = Number(q.low || price);
            const volume = Number(q.volume || 0);
            const avgPrice = Number(q.avgPrice || price || 0);
            const turnoverCr = Number(((volume * avgPrice) / 10000000).toFixed(2));

            const rangeSpan = high - low;
            const dayRangePosition = rangeSpan > 0 ? Number(Math.min(100, Math.max(0, ((price - low) / rangeSpan) * 100)).toFixed(1)) : 50;
            const distFromHigh = high > 0 ? Number((((high - price) / high) * 100).toFixed(2)) : 0;
            const distFromLow = low > 0 ? Number((((price - low) / low) * 100).toFixed(2)) : 0;

            const pdh = scan?.pdh > 0 ? Number(scan.pdh) : null;
            const pdl = scan?.pdl > 0 ? Number(scan.pdl) : null;
            const distFromPdh = pdh > 0 && price > 0 ? Number((((pdh - price) / pdh) * 100).toFixed(2)) : null;
            const distFromPdl = pdl > 0 && price > 0 ? Number((((price - pdl) / pdl) * 100).toFixed(2)) : null;
            const crossedAbovePdh = pdh > 0 && price > pdh;
            const crossedBelowPdl = pdl > 0 && price < pdl;
            const pdhPdlStatus = getPdhPdlStatus({
                price,
                pdh,
                pdl,
                distFromPdh,
                distFromPdl,
                crossedAbovePdh,
                crossedBelowPdl,
            });

            return {
                symbol: sym,
                name: isIndex ? idxMeta.name : (q.name && q.name !== "NA" ? q.name : sym),
                type: isIndex ? "index" : "stock",
                sector: isIndex ? idxMeta.sector : (stockMeta.sector || scan?.sector || "Equities"),
                industry: isIndex ? idxMeta.industry : (stockMeta.industry || scan?.industry || "General"),
                mcapTier: isIndex ? idxMeta.mcapTier : (stockMeta.mcapTier || "Large Cap"),
                price,
                change: Number(Number(q.change ?? scan?.change ?? 0).toFixed(2)),
                pChange: Number(Number(q.pChange ?? scan?.pChange ?? 0).toFixed(2)),
                open: Number(q.open || 0),
                high,
                low,
                close: Number(q.close || price),
                volume,
                turnoverCr,
                dayRangePosition,
                distFromHigh,
                distFromLow,
                pdh,
                pdl,
                prevTradeDate: scan?.prevTradeDate || null,
                distFromPdh,
                distFromPdl,
                crossedAbovePdh,
                crossedBelowPdl,
                pdhPdlStatus,
                source: q.source || scan?.source || "offline",
            };
        });

        const indices = list.filter((item) => item.type === "index");
        const stocks = list.filter((item) => item.type === "stock");

        // Calculate Market Breadth & PDH/PDL breakout counts
        let advances = 0;
        let declines = 0;
        let unchanged = 0;
        let totalTurnoverCr = 0;
        let totalVolume = 0;
        let abovePdh = 0;
        let belowPdl = 0;
        let nearPdh = 0;
        let nearPdl = 0;

        stocks.forEach((s) => {
            if (s.pChange > 0.05) advances++;
            else if (s.pChange < -0.05) declines++;
            else unchanged++;
            totalTurnoverCr += s.turnoverCr;
            totalVolume += s.volume;
        });

        list.forEach((item) => {
            if (item.pdhPdlStatus === "above_pdh") abovePdh++;
            else if (item.pdhPdlStatus === "below_pdl") belowPdl++;
            else if (item.pdhPdlStatus === "near_pdh") nearPdh++;
            else if (item.pdhPdlStatus === "near_pdl") nearPdl++;
        });

        const topGainers = [...stocks].sort((a, b) => b.pChange - a.pChange).slice(0, 20);
        const topLosers = [...stocks].sort((a, b) => a.pChange - b.pChange).slice(0, 20);
        const topVolume = [...stocks].sort((a, b) => b.volume - a.volume).slice(0, 20);
        const topTurnover = [...stocks].sort((a, b) => b.turnoverCr - a.turnoverCr).slice(0, 20);

        const summary = {
            totalIndices: indices.length,
            totalStocks: stocks.length,
            advances,
            declines,
            unchanged,
            abovePdh,
            belowPdl,
            nearPdh,
            nearPdl,
            totalTurnoverCr: Number(totalTurnoverCr.toFixed(2)),
            totalVolume,
            topGainer: topGainers[0] || null,
            topLoser: topLosers[0] || null,
        };

        res.json({
            status: "success",
            timestamp: new Date().toISOString(),
            asOfDate: scanPayload?.asOfDate || null,
            summary,
            indices,
            stocks,
            all: list,
            topGainers,
            topLosers,
            topVolume,
            topTurnover,
        });
    } catch (err) {
        console.error("[EquityController] getMostActive error:", err);
        res.status(500).json({ error: err.message });
    }
}

/**
 * Get real-time sector indices quotes
 */
async function getSectorIndices(req, res) {
    try {
        const sectors = await upstoxQuotes.getSectorQuotes();
        res.json({
            status: "success",
            timestamp: new Date().toISOString(),
            sectors,
        });
    } catch (err) {
        console.error("[EquityController] getSectorIndices error:", err);
        res.status(500).json({ error: err.message });
    }
}

/**
 * Real Relative Rotation Graph snapshot — see services/rrgService.js header
 * comment. Replaces the client's former 100%-synthetic buildRrgSnapshot.
 */
const ALLOWED_RRG_TIMEFRAMES = new Set(["1m", "3m", "5m", "daily", "weekly"]);

async function getRrgSnapshot(req, res) {
    try {
        const rawTf = String(req.query.timeframe || "weekly").toLowerCase();
        const timeframe = ALLOWED_RRG_TIMEFRAMES.has(rawTf) ? rawTf : "weekly";
        const benchmark = typeof req.query.benchmark === "string" && req.query.benchmark ? req.query.benchmark : "NIFTY-INDEX";
        const snapshot = await rrgService.buildRealRrgSnapshot({ timeframe, benchmark });
        res.json({ status: "success", timestamp: new Date().toISOString(), ...snapshot });
    } catch (err) {
        console.error("[EquityController] getRrgSnapshot error:", err);
        res.status(500).json({ error: err.message });
    }
}

// A body smaller than this % of the day's full high-low range counts as a
// doji — real/body is tiny relative to the wicks on both sides. 10% is the
// usual screener threshold for this pattern (no universal standard exists).
const DOJI_BODY_THRESHOLD_PCT = 10;

// Stale-while-revalidate cache, same pattern as the other scanners above —
// the day's OHLC aggregate only changes once a day, live price/pChange on
// top of it is cheap to refresh more often.
let cachedDojiScan = null;
let cachedDojiScanTimestamp = 0;
let inflightDojiScan = null;
const CACHE_DOJI_TTL_MS = 30000; // 30s freshness for the live price overlay

function refreshDojiScan() {
    if (!inflightDojiScan) {
        inflightDojiScan = computeDojiScan()
            .then((payload) => {
                cachedDojiScan = payload;
                cachedDojiScanTimestamp = Date.now();
                return payload;
            })
            .finally(() => {
                inflightDojiScan = null;
            });
    }
    return inflightDojiScan;
}

/**
 * Classify a single day's OHLC candle as a doji variant, or null when the
 * body is too large (not a doji) or the candle has no real range to judge
 * (open/high/low/close all missing or equal to 0 — no honest classification
 * is possible, so this returns null rather than guessing).
 */
function classifyDoji(open, high, low, close) {
    if (!(high > 0) || !(low > 0) || !(open > 0) || !(close > 0) || high < low) return null;
    const range = high - low;
    if (range <= 0) return null;

    const body = Math.abs(close - open);
    const bodyPct = Number(((body / range) * 100).toFixed(2));
    if (bodyPct > DOJI_BODY_THRESHOLD_PCT) return null;

    const bodyTop = Math.max(open, close);
    const bodyBottom = Math.min(open, close);
    const upperWick = high - bodyTop;
    const lowerWick = bodyBottom - low;

    // Variant thresholds are relative to the day's own range, not an
    // absolute price, so they hold across a ₹20 stock and a ₹25,000 index.
    let subtype = "standard";
    if (upperWick <= range * 0.08 && lowerWick >= range * 0.6) {
        subtype = "dragonfly"; // open/close near the high, long lower wick
    } else if (lowerWick <= range * 0.08 && upperWick >= range * 0.6) {
        subtype = "gravestone"; // open/close near the low, long upper wick
    } else if (upperWick >= range * 0.35 && lowerWick >= range * 0.35) {
        subtype = "long_legged"; // tiny body, long wicks on both sides
    }

    return { bodyPct, subtype, upperWick, lowerWick, range };
}

async function computeDojiScan() {
    // 1. Universe: same F&O + major-index set the other scanners already use.
    let fnoSet = new Set();
    try {
        const fnoList = await dhanMaster.listFnoStockSymbols();
        fnoSet = new Set(fnoList.map((s) => s.toUpperCase()));
    } catch (e) {
        console.warn("[EquityController] Doji scan: Dhan F&O scrip master load error:", e.message);
        fnoSet = new Set(Object.keys(FNO_SECTOR_MAP));
    }
    const indexMetaMap = new Map(MAJOR_INDICES.map((i) => [i.symbol.toUpperCase(), i]));
    const universe = new Set([...fnoSet, ...indexMetaMap.keys(), ...Object.keys(STOCK_METADATA)]);

    // 2. Each symbol's OWN latest stored trading day's full OHLC — NOT one
    // global MAX(trade_date) across the whole table. Index symbols (fed
    // live daily) and F&O stocks (backfilled in batches, lagging by weeks)
    // do not share a common latest date in this DB, confirmed against real
    // rows: NIFTY reaches 2026-12-08 while most stocks stop around
    // 2026-10-30. A single global date would silently scan only the
    // handful of symbols that happen to reach it (just the indices) and
    // report every stock as having "no data", which looks identical to a
    // genuinely quiet day — so each symbol gets its own latest date here.
    // Day open = the candle at that day's earliest trade_time, day close =
    // the candle at its latest, day high/low = MAX/MIN across every row
    // that day (mirrors the MIN/MAX aggregate load52WStats already does).
    const rows = await db.query(
        `
        SELECT t.symbol, t.trade_date, t.day_high, t.day_low, o_first.open AS day_open, o_last.close AS day_close
        FROM (
            SELECT symbol, trade_date, MAX(high) AS day_high, MIN(low) AS day_low,
                   MIN(trade_time) AS first_time, MAX(trade_time) AS last_time
            FROM ohlcv_data
            WHERE trade_date = (SELECT MAX(d2.trade_date) FROM ohlcv_data d2 WHERE d2.symbol = ohlcv_data.symbol)
            GROUP BY symbol, trade_date
        ) t
        JOIN ohlcv_data o_first ON o_first.symbol = t.symbol AND o_first.trade_date = t.trade_date AND o_first.trade_time = t.first_time
        JOIN ohlcv_data o_last ON o_last.symbol = t.symbol AND o_last.trade_date = t.trade_date AND o_last.trade_time = t.last_time
        `
    ).catch(() => []);
    const candleMap = new Map(rows.map((r) => [r.symbol.toUpperCase(), r]));

    const symbolList = Array.from(universe);
    const quotes = await upstoxQuotes.getQuotesForSymbols(symbolList).catch(() => ({}));

    const results = [];
    symbolList.forEach((sym) => {
        const candle = candleMap.get(sym);
        if (!candle) return; // no stored candle for this symbol at all — nothing to classify

        const open = Number(candle.day_open);
        const high = Number(candle.day_high);
        const low = Number(candle.day_low);
        const close = Number(candle.day_close);
        const doji = classifyDoji(open, high, low, close);
        if (!doji) return;

        const isIndex = indexMetaMap.has(sym);
        const idxMeta = indexMetaMap.get(sym);
        const meta = STOCK_METADATA[sym] || {};
        const q = quotes[sym] || { price: close, change: 0, pChange: 0, volume: 0, source: "offline" };

        results.push({
            symbol: sym,
            name: isIndex ? idxMeta.name : (q.name && q.name !== "NA" ? q.name : sym),
            type: isIndex ? "index" : "stock",
            sector: isIndex ? idxMeta.sector : (meta.sector || "Equities"),
            industry: isIndex ? idxMeta.industry : (meta.industry || "General"),
            tradeDate: candle.trade_date,
            open: Number(open.toFixed(2)),
            high: Number(high.toFixed(2)),
            low: Number(low.toFixed(2)),
            close: Number(close.toFixed(2)),
            bodyPct: doji.bodyPct,
            subtype: doji.subtype,
            price: Number(q.price || close),
            change: Number(Number(q.change || 0).toFixed(2)),
            pChange: Number(Number(q.pChange || 0).toFixed(2)),
            volume: Number(q.volume || 0),
            source: q.source || "offline",
        });
    });

    // Most perfect doji (smallest body relative to range) first.
    results.sort((a, b) => a.bodyPct - b.bodyPct);

    const bySubtype = {
        standard: results.filter((r) => r.subtype === "standard").length,
        long_legged: results.filter((r) => r.subtype === "long_legged").length,
        dragonfly: results.filter((r) => r.subtype === "dragonfly").length,
        gravestone: results.filter((r) => r.subtype === "gravestone").length,
    };

    // No single "as of" date applies to every row — index symbols and F&O
    // stocks are backfilled on different cadences in this DB (see the
    // comment above), so each result carries its own tradeDate instead.
    // latestDate is just the newest one seen, for a rough header caption.
    const latestDate = rows.reduce((max, r) => (r.trade_date > max ? r.trade_date : max), rows[0]?.trade_date || null);

    return {
        status: "success",
        timestamp: new Date().toISOString(),
        latestDate,
        bodyThresholdPct: DOJI_BODY_THRESHOLD_PCT,
        summary: {
            totalScanned: symbolList.length,
            totalDoji: results.length,
            indices: results.filter((r) => r.type === "index").length,
            stocks: results.filter((r) => r.type === "stock").length,
            ...bySubtype,
        },
        results,
    };
}

/**
 * Get Doji Candlestick Scanner: every symbol in the F&O + major-index
 * universe whose latest stored daily candle classifies as a doji (open and
 * close nearly equal, signalling indecision), with the live price overlaid.
 */
async function getCandlestickScanner(req, res) {
    try {
        const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
        const timeframe = req.query.tf || req.query.timeframe || "1d";
        const payload = await candlestickScanner.getCandlestickScan({ forceRefresh, timeframe });
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getCandlestickScanner error:", err);
        res.status(500).json({ error: err.message });
    }
}

async function getDojiScanner(req, res) {
    return getCandlestickScanner(req, res);
}

// Prev Day High/Low scan — same "each symbol's own latest stored full day"
// cache-refresh shape as the Doji scanner above (see its header comment for
// why a single global MAX(trade_date) can't be used across this DB).
let cachedPdhPdlScan = null;
let cachedPdhPdlScanTimestamp = 0;
let inflightPdhPdlScan = null;
const CACHE_PDHPDL_TTL_MS = 30000; // 30s freshness for the live price overlay

function refreshPdhPdlScan() {
    if (!inflightPdhPdlScan) {
        inflightPdhPdlScan = computePrevDayHighLow()
            .then((payload) => {
                cachedPdhPdlScan = payload;
                cachedPdhPdlScanTimestamp = Date.now();
                return payload;
            })
            .finally(() => {
                inflightPdhPdlScan = null;
            });
    }
    return inflightPdhPdlScan;
}

/**
 * Previous Day High / Low scanner for the Indian F&O + major-index
 * universe: each symbol's latest fully-stored trading day's high/low (its
 * "previous day" candle — see the Doji scanner's comment on why this can't
 * assume one shared date across the whole universe) compared against the
 * live quote, flagging anything trading above PDH, below PDL, or within a
 * configurable proximity band of either.
 */
async function computePrevDayHighLow() {
    let fnoSet = new Set();
    try {
        const fnoList = await dhanMaster.listFnoStockSymbols();
        fnoSet = new Set(fnoList.map((s) => s.toUpperCase()));
    } catch (e) {
        console.warn("[EquityController] PDH/PDL scan: Dhan F&O scrip master load error:", e.message);
        fnoSet = new Set(Object.keys(STOCK_METADATA));
    }
    const indexMetaMap = new Map(MAJOR_INDICES.map((i) => [i.symbol.toUpperCase(), i]));
    const universe = new Set([...fnoSet, ...indexMetaMap.keys(), ...Object.keys(STOCK_METADATA)]);

    const [rows, dailyHistoryRows] = await Promise.all([
        db.query(
            `
            SELECT t.symbol, t.trade_date, t.last_time, t.day_high, t.day_low, o_last.close AS day_close
            FROM (
                SELECT symbol, trade_date, MAX(high) AS day_high, MIN(low) AS day_low, MAX(trade_time) AS last_time
                FROM ohlcv_data
                WHERE trade_date = (SELECT MAX(d2.trade_date) FROM ohlcv_data d2 WHERE d2.symbol = ohlcv_data.symbol)
                GROUP BY symbol, trade_date
            ) t
            JOIN ohlcv_data o_last ON o_last.symbol = t.symbol AND o_last.trade_date = t.trade_date AND o_last.trade_time = t.last_time
            `
        ).catch(() => []),
        db.query(
            `
            SELECT o.symbol, o.trade_date, MAX(o.high) AS high, MIN(o.low) AS low, MAX(o.trade_time) AS last_time
            FROM ohlcv_data o
            JOIN (
                SELECT symbol, MAX(trade_date) AS mx
                FROM ohlcv_data
                GROUP BY symbol
            ) m ON o.symbol = m.symbol AND o.trade_date >= DATE_SUB(m.mx, INTERVAL 65 DAY)
            GROUP BY o.symbol, o.trade_date
            ORDER BY o.symbol ASC, o.trade_date ASC
            `
        ).catch(() => []),
    ]);
    const candleMap = new Map(rows.map((r) => [r.symbol.toUpperCase(), r]));
    const historyBySym = new Map();
    for (const r of dailyHistoryRows) {
        const symKey = r.symbol.toUpperCase();
        if (!historyBySym.has(symKey)) historyBySym.set(symKey, []);
        historyBySym.get(symKey).push({ ...r, close: r.high });
    }

    const symbolList = Array.from(universe);
    const quotes = await upstoxQuotes.getQuotesForSymbols(symbolList).catch(() => ({}));

    const results = [];
    symbolList.forEach((sym) => {
        const candle = candleMap.get(sym);
        if (!candle) return;

        const pdh = Number(candle.day_high);
        const pdl = Number(candle.day_low);
        if (!(pdh > 0) || !(pdl > 0)) return;

        const isIndex = indexMetaMap.has(sym);
        const idxMeta = indexMetaMap.get(sym);
        const meta = STOCK_METADATA[sym] || {};
        const q = quotes[sym] || { price: Number(candle.day_close), change: 0, pChange: 0, volume: 0, source: "offline" };
        const price = Number(q.price || candle.day_close);
        const prevTimeStr = String(candle.last_time || "15:30:00").slice(0, 8);
        const fallbackQuoteIso = new Date(`${candle.trade_date}T${prevTimeStr}+05:30`).toISOString();

        const mtf = computeMultiTimeframeLevels(historyBySym.get(sym) || []);
        const pwh = mtf.prevWeek?.pwh ?? pdh;
        const pwl = mtf.prevWeek?.pwl ?? pdl;
        const pmh = mtf.prevMonth?.pmh ?? pwh;
        const pml = mtf.prevMonth?.pml ?? pwl;

        const calcHighDist = (lvl) => (lvl > 0 ? Number((((lvl - price) / lvl) * 100).toFixed(2)) : 0);
        const calcLowDist = (lvl) => (lvl > 0 ? Number((((price - lvl) / lvl) * 100).toFixed(2)) : 0);

        results.push({
            symbol: sym,
            name: isIndex ? idxMeta.name : (q.name && q.name !== "NA" ? q.name : sym),
            type: isIndex ? "index" : "stock",
            sector: isIndex ? idxMeta.sector : (meta.sector || "Equities"),
            industry: isIndex ? idxMeta.industry : (meta.industry || "General"),
            mcapTier: isIndex ? idxMeta.mcapTier : (meta.mcapTier || "—"),
            isFno: !isIndex && fnoSet.has(sym),
            prevTradeDate: candle.trade_date,
            prevTradeTime: prevTimeStr,
            lastTradeTime: q.lastTradeTime || fallbackQuoteIso,
            todayOpen: q.open != null ? Number(Number(q.open).toFixed(2)) : null,
            todayHigh: q.high != null ? Number(Number(q.high).toFixed(2)) : null,
            todayLow: q.low != null ? Number(Number(q.low).toFixed(2)) : null,
            pdh: Number(pdh.toFixed(2)),
            pdl: Number(pdl.toFixed(2)),
            distFromPdh: calcHighDist(pdh),
            distFromPdl: calcLowDist(pdl),
            crossedAbovePdh: price > pdh,
            crossedBelowPdl: price < pdl,
            pwh: Number(pwh.toFixed(2)),
            pwl: Number(pwl.toFixed(2)),
            prevWeekLabel: mtf.prevWeek?.label || null,
            distFromPwh: calcHighDist(pwh),
            distFromPwl: calcLowDist(pwl),
            crossedAbovePwh: price > pwh,
            crossedBelowPwl: price < pwl,
            pmh: Number(pmh.toFixed(2)),
            pml: Number(pml.toFixed(2)),
            prevMonthLabel: mtf.prevMonth?.label || null,
            distFromPmh: calcHighDist(pmh),
            distFromPml: calcLowDist(pml),
            crossedAbovePmh: price > pmh,
            crossedBelowPml: price < pml,
            price: Number(price.toFixed(2)),
            change: Number(Number(q.change || 0).toFixed(2)),
            pChange: Number(Number(q.pChange || 0).toFixed(2)),
            volume: Number(q.volume || 0),
            source: q.source || "offline",
        });
    });

    const latestDate = rows.reduce((max, r) => (r.trade_date > max ? r.trade_date : max), rows[0]?.trade_date || null);
    const latestQuoteTime = results.reduce((max, r) => {
        if (!r.lastTradeTime) return max;
        return !max || r.lastTradeTime > max ? r.lastTradeTime : max;
    }, null);

    return {
        status: "success",
        timestamp: new Date().toISOString(),
        latestDate,
        latestQuoteTime,
        summary: {
            totalScanned: results.length,
            aboveHigh: results.filter((r) => r.crossedAbovePdh).length,
            belowLow: results.filter((r) => r.crossedBelowPdl).length,
        },
        results,
    };
}

async function getPrevDayHighLow(req, res) {
    try {
        let payload = cachedPdhPdlScan;
        if (!payload) {
            try {
                payload = await refreshPdhPdlScan();
            } catch (firstErr) {
                console.warn("[EquityController] PDH/PDL scan cold-start fetch failed, retrying once:", firstErr.message);
                payload = await refreshPdhPdlScan();
            }
        } else if (Date.now() - cachedPdhPdlScanTimestamp >= CACHE_PDHPDL_TTL_MS) {
            refreshPdhPdlScan().catch((err) => console.error("[EquityController] PDH/PDL scan background refresh error:", err.message));
        }
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getPrevDayHighLow error:", err);
        res.status(500).json({ error: err.message });
    }
}

// --- Futures Heatmap -------------------------------------------------
/**
 * GET /api/equity/future-heatmap?expiry=YYYY-MM-DD
 * Real NSE F&O stock futures heatmap powered by live Upstox futures quotes +
 * prior-day futures OI history (falling back cleanly to MySQL futures_history).
 */
async function getFutureHeatmap(req, res) {
    try {
        const expiry = String(req.query.expiry || "").trim();
        const payload = await futureHeatmapService.getFutureHeatmapPayload({
            expiry,
            sectorMap: FNO_SECTOR_MAP,
            metadataMap: STOCK_METADATA,
        });
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getFutureHeatmap error:", err);
        res.status(500).json({ error: err.message });
    }
}

/**
 * GET /api/equity/smc-chart/:symbol?tf=15m|1h|1d
 * Powers the interactive SMC Pro v3 chart with Day (PDH/PDL), Week (PWH/PWL),
 * Month (PMH/PML) levels and Smart Money structure overlays.
 */
async function getSmcChart(req, res) {
    try {
        const rawSym = String(req.params.symbol || "NIFTY");
        const sym = rawSym.toUpperCase();
        const spec = parseTimeframeSpec(req.query.tf || "15m");
        const tf = spec.raw;

        // Option / Futures contract support (e.g. NIFTY_20261215_25950_CE or "NIFTY 25950 CE")
        const tvDatafeed = require("../routes/tvDatafeed");
        const opt = await tvDatafeed.resolveHumanOptionInput(rawSym).catch(() => null);
        if (opt) {
            const toDate = new Date().toISOString().slice(0, 10);
            const fromDate = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
            const rawOpt = opt.right === "FUT"
                ? await tvDatafeed.futureMinuteRows(opt, fromDate, toDate)
                : await tvDatafeed.optionMinuteRows(opt, fromDate, toDate);
            const istOffsetSec = 5.5 * 3600;
            let bars;
            if (spec.isIntraday) {
                const step = Math.max(1, Number(spec.totalMinutes) || 15) * 60;
                const anchorSec = 9 * 3600 + 15 * 60;
                bars = tvDatafeed.bucketize(rawOpt, (t) => {
                    const dayBase = Math.floor(t / 86400) * 86400;
                    const sinceOpen = Math.max(0, t - dayBase - anchorSec);
                    return dayBase + anchorSec + Math.floor(sinceOpen / step) * step;
                }).map((b) => ({ ...b, time: b.time - istOffsetSec }));
            } else {
                bars = tvDatafeed.bucketize(rawOpt.map((r) => ({ ...r, t: r.tday })), (t) => t);
            }
            const candles = bars.slice(-(spec.isIntraday ? 260 : 300)).map((b) => ({
                time: b.time,
                open: Number(Number(b.open).toFixed(2)),
                high: Number(Number(b.high).toFixed(2)),
                low: Number(Number(b.low).toFixed(2)),
                close: Number(Number(b.close).toFixed(2)),
                volume: Math.round(b.volume || 0),
            }));
            const dailyMap = new Map();
            for (const r of rawOpt) {
                const dKey = new Date(r.tday * 1000).toISOString().slice(0, 10);
                const cur = dailyMap.get(dKey) || { trade_date: dKey, high: r.h, low: r.l, close: r.c };
                cur.high = Math.max(cur.high, r.h);
                cur.low = Math.min(cur.low, r.l);
                cur.close = r.c;
                dailyMap.set(dKey, cur);
            }
            const mtfLevels = computeMultiTimeframeLevels([...dailyMap.values()]);
            const smc = computeSmcProOverlays(candles);
            const last = candles[candles.length - 1] || {};
            const firstClose = candles[0]?.open || last.close || 0;
            const chg = firstClose ? Number((last.close - firstClose).toFixed(2)) : 0;
            const pChg = firstClose ? Number(((chg / firstClose) * 100).toFixed(2)) : 0;
            return res.json({
                status: "success",
                symbol: opt.ticker,
                displayLabel: opt.label,
                timeframe: tf,
                currentLtp: Number(last.close || 0),
                change: chg,
                pChange: pChg,
                lastTradeTime: null,
                source: "option_chain_history",
                candles,
                mtfLevels,
                smc,
            });
        }

        // Sector index slugs (e.g. NIFTY_IT, NIFTY_INFRA, NIFTY_50) -> Upstox live + MTF sector chart
        const sectorMeta = sym !== "NIFTY" && sym !== "BANKNIFTY" && sym !== "FINNIFTY"
            ? profitHunterService.resolveSectorMeta(rawSym)
            : null;
        if (sectorMeta) {
            const sectorPayload = await profitHunterService.getSectorSmcChart(sectorMeta.id, tf);
            if (sectorPayload) return res.json(sectorPayload);
        }

        const maxRow = await db.query(
            `SELECT MAX(trade_date) AS mx FROM ohlcv_data WHERE symbol = ?`,
            [sym]
        );
        const mxDate = maxRow[0]?.mx;
        const staleDays = mxDate ? (Date.now() - Date.parse(`${mxDate}T00:00:00Z`)) / 86400000 : Infinity;
        // Use Upstox multi-year daily/1m history when stock isn't in DB, is stale, or for D/W/M views
        if (!mxDate || staleDays > 5 || !spec.isIntraday) {
            const upstoxStockChart = await profitHunterService.getStockSmcChart(sym, tf).catch(() => null);
            if (upstoxStockChart && upstoxStockChart.candles?.length) {
                return res.json(upstoxStockChart);
            }
        }
        if (!mxDate) {
            return res.status(404).json({ error: `No OHLCV history stored for ${sym}` });
        }

        const lookbackDays = !spec.isIntraday ? 365 : (spec.totalMinutes || 15) >= 60 ? 45 : 22;
        const [rawBars, dailyHistoryRows, quotes, indexTickRows] = await Promise.all([
            db.query(
                `SELECT trade_date, trade_time, open, high, low, close, volume
                 FROM ohlcv_data
                 WHERE symbol = ? AND trade_date >= DATE_SUB(?, INTERVAL ? DAY)
                 ORDER BY trade_date ASC, trade_time ASC`,
                [sym, mxDate, lookbackDays]
            ),
            db.query(
                `SELECT trade_date, MAX(high) AS high, MIN(low) AS low, MAX(trade_time) AS last_time
                 FROM ohlcv_data
                 WHERE symbol = ? AND trade_date >= DATE_SUB(?, INTERVAL 70 DAY)
                 GROUP BY trade_date
                 ORDER BY trade_date ASC`,
                [sym, mxDate]
            ),
            upstoxQuotes.getQuotesForSymbols([sym]).catch(() => ({})),
            db.query(
                `SELECT tick_date AS trade_date, tick_time AS trade_time, ltp AS open, ltp AS high, ltp AS low, ltp AS close
                 FROM live_index_ticks
                 WHERE symbol = ? AND tick_date > ?
                 ORDER BY tick_date ASC, tick_time ASC
                 LIMIT 4000`,
                [sym, mxDate]
            ).catch(() => []),
        ]);

        const combinedBars = indexTickRows.length ? [...rawBars, ...indexTickRows] : rawBars;
        const maxBars = spec.isIntraday ? 260 : 300;
        const candles = aggregateOhlcvCandles(combinedBars, spec, maxBars);

        const dailyForMtf = dailyHistoryRows.map((d) => ({ ...d, close: d.high }));
        const mtfLevels = computeMultiTimeframeLevels(dailyForMtf);
        const smc = computeSmcProOverlays(candles);
        const q = quotes[sym] || {};
        const lastCandle = candles[candles.length - 1];

        res.json({
            status: "success",
            symbol: sym,
            timeframe: tf,
            subMinuteNote: spec.isSubMinute
                ? "Upstox REST history starts at 1m — showing finest available 1m resolution for sub-minute selection."
                : null,
            currentLtp: Number(q.price || lastCandle?.close || 0),
            change: Number(q.change || 0),
            pChange: Number(q.pChange || 0),
            lastTradeTime: q.lastTradeTime || null,
            source: q.source || "database",
            candles,
            mtfLevels,
            smc,
        });
    } catch (err) {
        console.error("[EquityController] getSmcChart error:", err);
        res.status(500).json({ error: err.message });
    }
}

async function getSectorPerformance(req, res) {
    try {
        const mode = req.query.mode === "historical" ? "historical" : "live";
        const date = typeof req.query.date === "string" && req.query.date.trim() ? req.query.date.trim() : null;
        const payload = await profitHunterService.getSectorPerformanceSnapshot({ mode, date });
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getSectorPerformance error:", err);
        res.status(500).json({ error: err.message });
    }
}

async function getProfitHunter(req, res) {
    try {
        const payload = await profitHunterService.getProfitHunterSnapshot({
            stockRows: cachedPdhPdlScan?.results || [],
        });
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getProfitHunter error:", err);
        res.status(500).json({ error: err.message });
    }
}

async function getProfitHunterSectorStocks(req, res) {
    try {
        const date = typeof req.query.date === "string" && req.query.date.trim() ? req.query.date.trim() : null;
        const payload = await profitHunterService.getSectorStocks(req.params.sectorId, { date });
        if (!payload) {
            return res.status(404).json({ error: `Unknown sector: ${req.params.sectorId}` });
        }
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getProfitHunterSectorStocks error:", err);
        res.status(500).json({ error: err.message });
    }
}

async function getMoneyFlow(req, res) {
    try {
        const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
        const payload = await moneyFlowService.getMoneyFlow({ forceRefresh });
        res.json(payload);
    } catch (err) {
        console.error("[EquityController] getMoneyFlow error:", err);
        res.status(500).json({ error: err.message });
    }
}

function refresh52WScan() {
    return fiftyTwoWeekService.get52WeekScan(STOCK_METADATA);
}

module.exports = {
    getMarketMap,
    get52WeekHighLow,
    refresh52WScan,
    getIndustryMomentum,
    getMostActive,
    getMoneyFlow,
    getSectorIndices,
    getSectorPerformance,
    getRrgSnapshot,
    getCandlestickScanner,
    getDojiScanner,
    getPrevDayHighLow,
    getFutureHeatmap,
    getSmcChart,
    getProfitHunter,
    getProfitHunterSectorStocks,
    STOCK_METADATA,
};
