// components/landing/SectionVisual.jsx — renders an admin-uploaded or default
// showcase image with reserved aspect ratio (prevents CLS) and proper loading
// priority, falling back to DashboardMockup only when no image is available.
import DashboardMockup from "./DashboardMockup";
import { resolveImageUrl } from "../../services/contentApi";

export default function SectionVisual({
    image,
    variant = 0,
    alt = "Bazaar Sync options backtesting and strategy analytics terminal",
    priority = false,
    className = "",
}) {
    if (image) {
        return (
            <div className={`overflow-hidden rounded-xl ${className}`}>
                <img
                    src={resolveImageUrl(image)}
                    alt={alt}
                    width={1280}
                    height={720}
                    fetchPriority={priority ? "high" : undefined}
                    loading={priority ? undefined : "lazy"}
                    decoding={priority ? "sync" : "async"}
                    className="block aspect-video w-full object-cover"
                />
            </div>
        );
    }
    return <DashboardMockup variant={variant} className={className} />;
}
