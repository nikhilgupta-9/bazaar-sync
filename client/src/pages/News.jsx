// pages/News.jsx — Footer "Market News" route, opens unified dashboard on Live News tab.
import MarketNewsEvents from "../components/newsEvents/MarketNewsEvents";

export default function News() {
    return <MarketNewsEvents defaultTab="news" />;
}
