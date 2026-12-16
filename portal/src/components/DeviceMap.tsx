import "leaflet/dist/leaflet.css";
import { useEffect } from "react";
import { Circle, CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { LocationReport } from "../api";
import { formatDateTime } from "../lib/format";

interface Props {
  /** Newest first. The first one is drawn as the current position. */
  locations: LocationReport[];
}

/** Moves the map when a newer fix arrives, without fighting the user's panning otherwise. */
function FollowLatest({ latest }: { latest: LocationReport }) {
  const map = useMap();
  useEffect(() => {
    map.setView([latest.lat, latest.lng], Math.max(map.getZoom(), zoomFor(latest.accuracy)), { animate: true });
    // Only when the fix itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest.id]);
  return null;
}

/** Wider view for a rough fix, so the whole accuracy circle fits. */
function zoomFor(accuracy: number | null) {
  if (accuracy == null || accuracy > 1000) return 13;
  if (accuracy > 200) return 15;
  return 17;
}

export default function DeviceMap({ locations }: Props) {
  const [latest, ...older] = locations;
  if (!latest) return null;
  const trail = locations.map((l) => [l.lat, l.lng] as [number, number]);

  return (
    <MapContainer
      className="map"
      center={[latest.lat, latest.lng]}
      zoom={zoomFor(latest.accuracy)}
      scrollWheelZoom={false}
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      <FollowLatest latest={latest} />

      {trail.length > 1 && <Polyline positions={trail} pathOptions={{ className: "map-trail" }} />}
      {older.map((l) => (
        <CircleMarker key={l.id} center={[l.lat, l.lng]} radius={4} pathOptions={{ className: "map-old" }}>
          <Tooltip>{formatDateTime(l.capturedAt)}</Tooltip>
        </CircleMarker>
      ))}

      {latest.accuracy != null && (
        <Circle center={[latest.lat, latest.lng]} radius={latest.accuracy} pathOptions={{ className: "map-accuracy" }} />
      )}
      <CircleMarker center={[latest.lat, latest.lng]} radius={8} pathOptions={{ className: "map-current" }}>
        <Tooltip direction="top" offset={[0, -8]}>
          Latest: {formatDateTime(latest.capturedAt)}
        </Tooltip>
      </CircleMarker>
    </MapContainer>
  );
}
