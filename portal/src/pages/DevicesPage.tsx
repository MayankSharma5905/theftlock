import { Link } from "react-router-dom";
import { api } from "../api";
import { Alert, BatteryBadge, Spinner, StatusBadge } from "../components/ui";
import { useNow } from "../hooks/useNow";
import { useResource } from "../hooks/useResource";
import { errorMessage, timeAgo } from "../lib/format";

export function DevicesPage() {
  const { data, error, loading, reload } = useResource(() => api.listDevices().then((r) => r.devices), [], {
    pollMs: 15_000,
  });
  const now = useNow(30_000);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Your devices</h1>
          <p className="muted">Phones you've registered. Status refreshes automatically.</p>
        </div>
        <Link to="/devices/new" className="btn btn-primary">Add device</Link>
      </div>

      {error != null && (
        <Alert>
          {errorMessage(error)}{" "}
          <button className="btn btn-link" onClick={() => void reload()}>Retry</button>
        </Alert>
      )}

      {loading && !data && <Spinner />}

      {data && data.length === 0 && (
        <div className="card empty">
          <h2>No devices yet</h2>
          <p className="muted">Add your phone, then install the app on it to connect it to your account.</p>
          <Link to="/devices/new" className="btn btn-primary">Add your first device</Link>
        </div>
      )}

      {data && data.length > 0 && (
        <ul className="device-list">
          {data.map((d) => (
            <li key={d.id}>
              <Link to={`/devices/${d.id}`} className="card device-row">
                <div className="device-main">
                  <span className="name-row">
                    <span className="device-name">{d.name}</span>
                    {d.battery && <BatteryBadge battery={d.battery} stale={d.connection !== "ONLINE"} now={now} />}
                  </span>
                  <span className="muted">
                    {d.model} · {d.os} {d.androidVersion}
                  </span>
                </div>
                <div className="device-side">
                  <StatusBadge connection={d.connection} />
                  <span className="muted small">
                    {d.status === "PENDING" ? `Added ${timeAgo(d.createdAt, now)}` : `Seen ${timeAgo(d.lastSeenAt, now)}`}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
