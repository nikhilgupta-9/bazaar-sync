import { Routes, Route, Navigate } from "react-router-dom";
import AdminLayout from "./components/AdminLayout";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Users from "./pages/Users";
import Payments from "./pages/Payments";
import Positions from "./pages/Positions";
import Strategies from "./pages/Strategies";
import InstituteAccess from "./pages/InstituteAccess";
import Plans from "./pages/Plans";
import Events from "./pages/Events";
import Terms from "./pages/Terms";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import SocialLinks from "./pages/SocialLinks";
import Seo from "./pages/Seo";
import HomePage from "./pages/HomePage";
import LotSizeHistory from "./pages/LotSizeHistory";
import DataExtraction from "./pages/DataExtraction";
import DataCoverage from "./pages/DataCoverage";
import ExpiryStatus from "./pages/ExpiryStatus";
import GreeksCoverage from "./pages/GreeksCoverage";
import DataImport from "./pages/DataImport";
import DataExportPrune from "./pages/DataExportPrune";
import DataSettings from "./pages/DataSettings";
import GoogleDriveArchive from "./pages/GoogleDriveArchive";
import BitcoinDownloader from "./pages/BitcoinDownloader";
import SampleDataImporter from "./pages/SampleDataImporter";
import AdminSecurity from "./pages/AdminSecurity";
import DayTraderAccess from "./pages/DayTraderAccess";

export default function App() {
    return (
        <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<AdminLayout />}>
                <Route path="/" element={<Overview />} />
                <Route path="/users" element={<Users />} />
                <Route path="/payments" element={<Payments />} />
                <Route path="/positions" element={<Positions />} />
                <Route path="/strategies" element={<Strategies />} />
                <Route path="/day-trader-access" element={<DayTraderAccess />} />
                <Route path="/admin-security" element={<AdminSecurity />} />
                <Route path="/home-page" element={<HomePage />} />
                <Route path="/institute-access" element={<InstituteAccess />} />
                <Route path="/plans" element={<Plans />} />
                <Route path="/events" element={<Events />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/social-links" element={<SocialLinks />} />
                <Route path="/seo" element={<Seo />} />
                <Route path="/lot-size-history" element={<LotSizeHistory />} />
                <Route path="/data-gdrive-archive" element={<GoogleDriveArchive />} />
                <Route path="/data-bitcoin" element={<BitcoinDownloader />} />
                <Route path="/data-sample" element={<SampleDataImporter />} />
                <Route path="/data-extraction" element={<DataExtraction />} />
                <Route path="/data-coverage" element={<DataCoverage />} />
                <Route path="/expiry-status" element={<ExpiryStatus />} />
                <Route path="/greeks-coverage" element={<GreeksCoverage />} />
                <Route path="/data-import" element={<DataImport />} />
                <Route path="/data-export-prune" element={<DataExportPrune />} />
                <Route path="/data-settings" element={<DataSettings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );
}
