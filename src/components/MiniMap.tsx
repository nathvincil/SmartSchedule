import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { geocode, type GeoPoint, type LatLng } from "../lib/maps";
import { MapPin } from "lucide-react";

/** Small OpenStreetMap preview (no API key). Geocodes the address via the backend. */
export default function MiniMap({ location, height = 150, near, point }: { location: string; height?: number; near?: LatLng | null; point?: GeoPoint | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "none">("loading");

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    Promise.resolve(point || geocode(location, near)).then((pt) => {
      if (cancelled) return;
      if (!pt || !ref.current) {
        setStatus("none");
        return;
      }
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#7c5cff";
      if (!mapRef.current) {
        mapRef.current = L.map(ref.current, {
          zoomControl: false,
          attributionControl: false,
          scrollWheelZoom: false,
          dragging: true,
          doubleClickZoom: false,
        });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(mapRef.current);
      }
      mapRef.current.setView([pt.lat, pt.lon], 14);
      markerRef.current?.remove();
      markerRef.current = L.circleMarker([pt.lat, pt.lon], {
        radius: 9,
        color: "#ffffff",
        weight: 3,
        fillColor: accent,
        fillOpacity: 1,
      }).addTo(mapRef.current);
      setStatus("ok");
      setTimeout(() => mapRef.current?.invalidateSize(), 60);
      setTimeout(() => mapRef.current?.invalidateSize(), 260);
    });
    return () => {
      cancelled = true;
    };
  }, [location, near?.lat, near?.lng, point?.lat, point?.lon]);

  useEffect(
    () => () => {
      mapRef.current?.remove();
      mapRef.current = null;
    },
    []
  );

  return (
    <div className="relative rounded-2xl overflow-hidden" style={{ height, background: "var(--fill)" }}>
      <div ref={ref} style={{ height: "100%", width: "100%", opacity: status === "ok" ? 1 : 0, transition: "opacity .3s" }} />
      {status !== "ok" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5" style={{ color: "var(--text-dim)" }}>
          <MapPin size={20} />
          <span className="text-[12px]">{status === "loading" ? "…" : location}</span>
        </div>
      )}
    </div>
  );
}
