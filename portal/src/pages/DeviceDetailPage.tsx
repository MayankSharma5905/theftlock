import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api, ApiError, type Device, type Enrollment } from "../api";
import { EnrollmentPanel } from "../components/EnrollmentPanel";
import { FindPhonePanel } from "../components/FindPhonePanel";
import { Alert, BatteryBadge, Spinner, StatusBadge } from "../components/ui";
import { useNow } from "../hooks/useNow";
import { useResource } from "../hooks/useResource";
import { errorMessage, formatDateTime, formatImei, timeAgo } from "../lib/format";

export function DeviceDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const now = useNow(30_000);

  // A code arrives in router state right after "Add device".
  const [enrollment, setEnrollment] = useState<Enrollment | undefined>(
    () => (location.state as { enrollment?: Enrollment } | null)?.enrollment,
  );
  const [reenrolling, setReenrolling] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string>();
  const [justConnected, setJustConnected] = useState(false);
  const [fastPoll, setFastPoll] = useState(true);

  const { data: device, error, loading, reload } = useResource(() => api.getDevice(id).then((r) => r.device), [id], {
    // Poll quickly while waiting for the phone to connect.
    pollMs: fastPoll ? 4_000 : 30_000,
  });

  const waitingForPhone = device?.status === "PENDING" || reenrolling;
  useEffect(() => setFastPoll(waitingForPhone), [waitingForPhone]);

  // Celebrate the moment the phone enrolls.
  const prevStatus = useRef<Device["status"]>(undefined);
  useEffect(() => {
    if (!device) return;
    if (prevStatus.current === "PENDING" && device.status === "ACTIVE") {
      setJustConnected(true);
      setEnrollment(undefined);
    }
    prevStatus.current = device.status;
  }, [device]);

  async function newCode() {
    setCodeBusy(true);
    setCodeError(undefined);
    try {
      const res = await api.newEnrollmentCode(id);
      setEnrollment(res.enrollment);
    } catch (err) {
      setCodeError(errorMessage(err));
    } finally {
      setCodeBusy(false);
    }
  }

  if (loading && !device) return <Spinner />;

  if (!device) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <>
        <p className="breadcrumb"><Link to="/devices" className="link">← Devices</Link></p>
        <Alert>{missing ? "This device doesn't exist or isn't on your account." : errorMessage(error)}</Alert>
        {!missing && <button className="btn btn-ghost" onClick={() => void reload()}>Retry</button>}
      </>
    );
  }

  const showEnrollment = device.status === "PENDING" || reenrolling;

  return (
    <>
      <p className="breadcrumb"><Link to="/devices" className="link">← Devices</Link></p>

      <div className="page-head">
        <div>
          <div className="name-row">
            <h1>{device.name}</h1>
            {device.battery && (
              <BatteryBadge battery={device.battery} stale={device.connection !== "ONLINE"} now={now} />
            )}
          </div>
          <p className="muted">{device.model} · {device.os} {device.androidVersion}</p>
        </div>
        <StatusBadge connection={device.connection} />
      </div>

      {error != null && <Alert>Couldn't refresh: {errorMessage(error)}</Alert>}
      {justConnected && (
        <Alert kind="success">
          The phone is connected. TheftLock is now protecting <strong>{device.name}</strong>.
        </Alert>
      )}
      {codeError && <Alert>{codeError}</Alert>}

      {showEnrollment &&
        (enrollment ? (
          <>
            <EnrollmentPanel enrollment={enrollment} onNewCode={() => void newCode()} busy={codeBusy} />
            {reenrolling && (
              <div className="reenroll-done">
                <span className="muted">Once the app accepts the code, the old installation stops working.</span>
                <button className="btn btn-ghost btn-sm" onClick={() => { setReenrolling(false); setEnrollment(undefined); }}>
                  Done
                </button>
              </div>
            )}
          </>
        ) : (
          <section className="card">
            <h2>Connect the phone</h2>
            <p className="muted">Get a code to enter in the TheftLock app on this phone. Codes last 15 minutes.</p>
            <button className="btn btn-primary" onClick={() => void newCode()} disabled={codeBusy}>
              {codeBusy ? "Creating…" : "Get enrollment code"}
            </button>
          </section>
        ))}

      {device.status !== "PENDING" && <FindPhonePanel key={device.id} device={device} now={now} onChanged={reload} />}

      <section className="card">
        <h2>Details</h2>
        <dl className="details">
          <dt>IMEI</dt>
          <dd className="tabular">{formatImei(device.imei)}</dd>
          <dt>Model</dt>
          <dd>{device.model}</dd>
          <dt>Operating system</dt>
          <dd>{device.os} {device.androidVersion}</dd>
          <dt>Added</dt>
          <dd>{formatDateTime(device.createdAt)}</dd>
          <dt>Last seen</dt>
          <dd>
            {device.lastSeenAt ? (
              <span title={formatDateTime(device.lastSeenAt)}>{timeAgo(device.lastSeenAt, now)}</span>
            ) : (
              "Not yet"
            )}
          </dd>
        </dl>
      </section>

      {device.status === "ACTIVE" && !reenrolling && (
        <section className="card card-quiet">
          <h2>Reconnect the app</h2>
          <p className="muted">
            Reinstalled the app or reset the phone? Get a new code and enter it in the app. The old installation stops
            working once the new one connects.
          </p>
          <button
            className="btn btn-ghost"
            onClick={() => {
              setReenrolling(true);
              setJustConnected(false);
              void newCode();
            }}
          >
            Get a new enrollment code
          </button>
        </section>
      )}
    </>
  );
}
