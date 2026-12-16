import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, type Command, type CommandStatus, type Device, type LocationReport } from "../api";
import { useResource } from "../hooks/useResource";
import { errorMessage, formatDateTime, timeAgo } from "../lib/format";
import { LockDialog } from "./LockDialog";
import { Alert, CopyButton, Spinner } from "./ui";

// Leaflet is the biggest dependency; only load it when there is something to show.
const DeviceMap = lazy(() => import("./DeviceMap"));

const OPEN: CommandStatus[] = ["PENDING", "SENT", "DELIVERED"];
const isOpen = (c: Command) => OPEN.includes(c.status);

/** How long the phone keeps the alarm going on its own. Matches the app. */
const ALARM_AUTO_STOP_MS = 5 * 60_000;
/** How long after a Locate the phone may still send better fixes (plus delivery time). */
const LOCATE_REFINE_MS = 2 * 60_000;
/** Above this, explain why the fix is rough. */
const ROUGH_ACCURACY_M = 100;
/** On opening the page, ask the phone for a fresh position unless the last one is newer than this. */
const AUTO_LOCATE_IF_OLDER_MS = 2 * 60_000;
/** After a Locate fails because location is off, refresh the map quickly for this long. */
const WATCH_LOCATION_ON_MS = 30 * 60_000;

/** Enough for about five hours of movement with live tracking. */
const MAX_LOCATIONS = 300;
/** The route shows the last day, or at least this many positions. */
const ROUTE_MS = 24 * 60 * 60_000;
const ROUTE_MIN_POINTS = 20;
/** Rougher positions than this would draw false detours in the route. */
const ROUTE_MAX_ACCURACY_M = 200;

/** The phone's reason when a Locate fails because location is switched off. */
const isLocationOff = (c: Command) => c.status === "FAILED" && (c.error ?? "").startsWith("Location is turned off");

const TYPE_LABEL: Record<Command["type"], string> = {
  LOCATE: "Locate",
  ALARM_START: "Play alarm",
  ALARM_STOP: "Stop alarm",
  LOCK: "Lock",
  TRACK_START: "Live tracking",
  TRACK_STOP: "Stop tracking",
};

const STATUS_LABEL: Record<CommandStatus, string> = {
  PENDING: "Sending",
  SENT: "Waiting for phone",
  DELIVERED: "Phone received it",
  DONE: "Done",
  FAILED: "Failed",
  EXPIRED: "No response",
};

/** One sentence about where a command is, written for the owner. `latest` is the newest position on the map. */
function describe(c: Command, now: number, latest?: LocationReport): string {
  switch (c.status) {
    case "PENDING":
      return "Sending to the phone…";
    case "SENT":
      return "Waiting for the phone to respond. On a weak connection this can take a few minutes.";
    case "DELIVERED":
      return c.type === "LOCATE" ? "The phone got the request and is finding its location…" : "The phone got the request…";
    case "DONE":
      if (c.type === "LOCATE") {
        const refining = now - new Date(c.createdAt).getTime() < LOCATE_REFINE_MS;
        if (refining) {
          return "Located. The phone keeps sending more precise positions for up to a minute; the map updates by itself.";
        }
        // Same time as "Last located" under the map, even when a routine report came in after this Locate.
        const own = c.location?.capturedAt ?? c.updatedAt;
        if (!latest || new Date(latest.capturedAt) <= new Date(own)) return `Located ${timeAgo(own, now)}.`;
        return latest.commandId === c.id
          ? `Located ${timeAgo(latest.capturedAt, now)}.`
          : `The phone sent a newer position by itself ${timeAgo(latest.capturedAt, now)}.`;
      }
      if (c.type === "ALARM_START") return "The alarm is ringing on the phone. It stops by itself after 5 minutes.";
      if (c.type === "LOCK") return "The phone is locked and showing your message. Its own PIN unlocks it.";
      if (c.type === "TRACK_START") return "The phone started live tracking.";
      if (c.type === "TRACK_STOP") return "The phone stopped live tracking.";
      return "The alarm has stopped.";
    case "FAILED":
      return c.error ?? "The phone couldn't complete this.";
    case "EXPIRED":
      if (c.type === "TRACK_START") return "The phone didn't respond yet. If live tracking is still on, it starts by itself once the phone is back online.";
      if (c.type === "TRACK_STOP") return "The phone didn't respond yet. It stops tracking at its next check-in.";
      return "The phone didn't respond within 10 minutes. It may be switched off or without internet.";
  }
}

/** Best guess at whether the alarm is ringing right now, from the latest alarm command. */
function alarmState(commands: Command[], now: number): "off" | "starting" | "ringing" {
  const last = commands.find((c) => c.type === "ALARM_START" || c.type === "ALARM_STOP");
  if (!last || last.type !== "ALARM_START") return "off";
  if (isOpen(last)) return "starting";
  if (last.status === "DONE" && now - new Date(last.updatedAt).getTime() < ALARM_AUTO_STOP_MS) return "ringing";
  return "off";
}

export function FindPhonePanel({
  device,
  now,
  onChanged,
}: {
  device: Device;
  now: number;
  /** The device itself changed (live tracking switched on or off): load it again. */
  onChanged: () => Promise<unknown>;
}) {
  const connected = device.status === "ACTIVE";
  const tracking = device.trackingUntil != null && new Date(device.trackingUntil).getTime() > now;
  const [sending, setSending] = useState<Command["type"]>();
  const [sendError, setSendError] = useState<string>();
  const [lockOpen, setLockOpen] = useState(false);

  const commands = useResource(() => api.listCommands(device.id, 8).then((r) => r.commands), [device.id]);
  const list = commands.data ?? [];
  const inFlight = list.some(isOpen);
  const alarm = alarmState(list, now);

  // Fast polling while a command is open; slow otherwise (catches commands sent from another tab).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) void commands.reload();
    }, inFlight ? 2_500 : 30_000);
    return () => window.clearInterval(id);
  }, [inFlight, commands.reload]);

  // After a Locate the phone sends a quick rough fix, then better ones for up to ~45 s,
  // so keep the map fresh for a while. Otherwise refresh slowly: the phone also reports
  // on its own about every 15 minutes, when its battery runs low, and when location is
  // switched back on after a failed Locate.
  const lastLocate = list.find((c) => c.type === "LOCATE");
  const sinceLocate = lastLocate ? Date.now() - new Date(lastLocate.createdAt).getTime() : Infinity;
  const refining = sinceLocate < LOCATE_REFINE_MS;
  // The phone reports by itself once location is switched back on; watch closely for a while.
  const waitingForLocationOn = lastLocate != null && isLocationOff(lastLocate) && sinceLocate < WATCH_LOCATION_ON_MS;
  const locations = useResource(() => api.listLocations(device.id, MAX_LOCATIONS).then((r) => r.locations), [device.id], {
    pollMs: refining ? 3_000 : waitingForLocationOn ? 5_000 : tracking ? 10_000 : 30_000,
  });
  const lastLocateDone = lastLocate?.status === "DONE" ? lastLocate.id : undefined;
  useEffect(() => {
    if (lastLocateDone) void locations.reload();
  }, [lastLocateDone, locations.reload]);

  const showCommand = (command: Command) =>
    commands.setData((prev) => [command, ...(prev ?? []).filter((c) => c.id !== command.id)]);

  async function send(type: Exclude<Command["type"], "LOCK">) {
    setSending(type);
    setSendError(undefined);
    try {
      const { command } =
        type === "LOCATE"
          ? await api.locate(device.id)
          : type === "TRACK_START" || type === "TRACK_STOP"
            ? await api.tracking(device.id, type === "TRACK_START" ? "start" : "stop")
            : await api.alarm(device.id, type === "ALARM_START" ? "start" : "stop");
      showCommand(command);
      if (type === "TRACK_START" || type === "TRACK_STOP") await onChanged();
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(undefined);
    }
  }

  const latestCommand = list[0];
  const locking = list.some((c) => c.type === "LOCK" && isOpen(c));
  const locating = list.some((c) => c.type === "LOCATE" && isOpen(c));

  // Opening (or refreshing) the page asks for the current position by itself, once,
  // after both lists have loaded so we know whether one is already on its way.
  const autoLocated = useRef(false);
  useEffect(() => {
    if (autoLocated.current || !connected || commands.data === undefined || locations.data === undefined) return;
    autoLocated.current = true;
    if (locating) return;
    const newest = locations.data[0];
    const age = newest ? Date.now() - new Date(newest.capturedAt).getTime() : Infinity;
    if (age >= AUTO_LOCATE_IF_OLDER_MS) void send("LOCATE");
    // send() is recreated each render; this runs once per page visit, so that's fine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, commands.data, locations.data, locating]);

  // Until the history loads, draw the last position the device list already knows.
  const shownLocations: LocationReport[] | undefined =
    locations.data ??
    (device.lastLocation
      ? [
          {
            id: "last-known",
            lat: device.lastLocation.lat,
            lng: device.lastLocation.lng,
            accuracy: device.lastLocation.accuracy,
            capturedAt: device.lastLocation.locatedAt ?? device.lastSeenAt ?? device.createdAt,
            receivedAt: device.lastLocation.locatedAt ?? device.lastSeenAt ?? device.createdAt,
            commandId: null,
          },
        ]
      : undefined);
  const latest = shownLocations?.[0];
  const route = shownLocations?.filter(
    (l, i) =>
      i === 0 ||
      ((i < ROUTE_MIN_POINTS || now - new Date(l.capturedAt).getTime() < ROUTE_MS) &&
        (l.accuracy == null || l.accuracy <= ROUTE_MAX_ACCURACY_M)),
  );
  // Asked for, but neither confirmed by the phone nor visible from a position it sent by itself since.
  const lastTrack = list.find((c) => c.type === "TRACK_START" || c.type === "TRACK_STOP");
  const trackingUnconfirmed =
    lastTrack?.type === "TRACK_START" &&
    lastTrack.status !== "DONE" &&
    !locations.data?.some((l) => l.commandId == null && new Date(l.receivedAt) > new Date(lastTrack.createdAt));
  // A Locate failed (e.g. location was off) but the phone has reported since: that's the news.
  const recovered =
    latestCommand?.type === "LOCATE" &&
    latestCommand.status === "FAILED" &&
    latest != null &&
    new Date(latest.receivedAt).getTime() > new Date(latestCommand.updatedAt).getTime();

  return (
    <section className="card find">
      <div className="find-head">
        <div>
          <h2>Find this phone</h2>
          <p className="muted">
            {connected
              ? "Ask the phone for its location, follow it live, make it ring at full volume, or lock it with a message for whoever has it."
              : "Connect the TheftLock app on this phone first."}
          </p>
        </div>
        <div className="actions-row">
          <button
            className="btn btn-primary"
            disabled={!connected || sending != null || locating}
            onClick={() => void send("LOCATE")}
          >
            <PinIcon />
            {sending === "LOCATE" ? "Sending…" : locating ? "Locating…" : "Locate now"}
          </button>
          <button
            className={tracking ? "btn btn-danger" : "btn"}
            disabled={!connected || sending != null}
            onClick={() => void send(tracking ? "TRACK_STOP" : "TRACK_START")}
          >
            <RouteIcon />
            {sending === "TRACK_START" || sending === "TRACK_STOP" ? "Sending…" : tracking ? "Stop tracking" : "Track live"}
          </button>
          {alarm === "off" ? (
            <button className="btn" disabled={!connected || sending != null} onClick={() => void send("ALARM_START")}>
              <BellIcon />
              {sending === "ALARM_START" ? "Sending…" : "Play alarm"}
            </button>
          ) : (
            <button className="btn btn-danger" disabled={!connected || sending != null} onClick={() => void send("ALARM_STOP")}>
              <BellIcon />
              {sending === "ALARM_STOP" ? "Sending…" : "Stop alarm"}
            </button>
          )}
          <button
            className="btn"
            disabled={!connected || sending != null || locking}
            onClick={() => {
              setSendError(undefined);
              setLockOpen(true);
            }}
          >
            <LockIcon />
            {locking ? "Locking…" : "Lock"}
          </button>
        </div>
      </div>

      {lockOpen && (
        <LockDialog
          device={device}
          previous={list.find((c) => c.type === "LOCK")?.lock ?? undefined}
          onClose={() => setLockOpen(false)}
          onSent={(command) => {
            showCommand(command);
            setLockOpen(false);
          }}
        />
      )}

      {tracking && (
        <div className={trackingUnconfirmed ? "cmd-live" : "cmd-live cmd-live-done"}>
          <span>
            <strong>{trackingUnconfirmed ? "Live tracking requested" : "Live tracking is on"}</strong> until{" "}
            {formatDateTime(device.trackingUntil)}.{" "}
            {trackingUnconfirmed
              ? "Waiting for the phone to start. If it's off or offline, it starts once it's back."
              : "The phone sends its position about every minute while it moves, and about every 5 minutes while it stays put. This uses more battery."}
          </span>
        </div>
      )}

      {sendError && <Alert>{sendError}</Alert>}
      {latestCommand && recovered ? (
        <div className="cmd-live cmd-live-done" role="status" aria-live="polite">
          <span>
            <strong>Locate:</strong>{" "}
            {isLocationOff(latestCommand)
              ? "Location was switched back on and the phone sent its position"
              : "That request failed, but the phone has since sent its position by itself"}{" "}
            {timeAgo(latest.receivedAt, now)}.
          </span>
        </div>
      ) : latestCommand && (
        <div className={`cmd-live cmd-live-${latestCommand.status.toLowerCase()}`} role="status" aria-live="polite">
          {isOpen(latestCommand) && <span className="spinner spinner-sm" aria-hidden />}
          <span>
            <strong>{TYPE_LABEL[latestCommand.type]}:</strong> {describe(latestCommand, now, latest)}
          </span>
        </div>
      )}

      {latest ? (
        <>
          <Suspense fallback={<div className="map map-placeholder"><Spinner label="Loading map…" /></div>}>
            <DeviceMap locations={route!} />
          </Suspense>
          <div className="location-meta">
            <span>
              Last located <strong title={formatDateTime(latest.capturedAt)}>{timeAgo(latest.capturedAt, now)}</strong>
              {latest.accuracy != null && <> · within about {Math.round(latest.accuracy)} m</>}
            </span>
            <span className="actions-row">
              <CopyButton text={`${latest.lat.toFixed(6)}, ${latest.lng.toFixed(6)}`} label="Copy coordinates" />
              <a
                className="btn btn-ghost btn-sm"
                href={`https://www.google.com/maps/search/?api=1&query=${latest.lat},${latest.lng}`}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open in Google Maps
              </a>
            </span>
          </div>
          {latest.accuracy != null && latest.accuracy > ROUGH_ACCURACY_M && (
            <p className="muted small rough-hint">
              This is a rough position. Phones get within a few metres outdoors with GPS; indoors, or with Google
              Location Accuracy turned off on the phone, they often only manage 100–500 m.
            </p>
          )}
        </>
      ) : locations.loading ? (
        <Spinner label="Loading locations…" />
      ) : (
        connected && (
          <p className="muted small no-location">
            {locating || sending === "LOCATE"
              ? "No location yet. Asking the phone for its first one…"
              : "No location yet. Press “Locate now” to get the first one."}
          </p>
        )
      )}
      {locations.error != null && <Alert>Couldn't load locations: {errorMessage(locations.error)}</Alert>}

      {list.length > 0 && (
        <details className="activity">
          <summary>Recent activity</summary>
          <ul>
            {list.map((c) => (
              <li key={c.id}>
                <span className="activity-type">{TYPE_LABEL[c.type]}</span>
                <span className={`pill pill-${c.status.toLowerCase()}`}>{STATUS_LABEL[c.status]}</span>
                <span className="muted small" title={formatDateTime(c.createdAt)}>{timeAgo(c.createdAt, now)}</span>
                {c.status === "FAILED" && c.error && <span className="activity-error small">{c.error}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function PinIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

function RouteIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="5" r="2.5" />
      <path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="5" y="11" width="14" height="9.5" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}
