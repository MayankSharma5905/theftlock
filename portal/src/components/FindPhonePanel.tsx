import { lazy, Suspense, useEffect, useState } from "react";
import { api, type Command, type CommandStatus, type Device } from "../api";
import { useResource } from "../hooks/useResource";
import { errorMessage, formatDateTime, timeAgo } from "../lib/format";
import { Alert, CopyButton, Spinner } from "./ui";

// Leaflet is the biggest dependency; only load it when there is something to show.
const DeviceMap = lazy(() => import("./DeviceMap"));

const OPEN: CommandStatus[] = ["PENDING", "SENT", "DELIVERED"];
const isOpen = (c: Command) => OPEN.includes(c.status);

/** How long the phone keeps the alarm going on its own. Matches the app. */
const ALARM_AUTO_STOP_MS = 5 * 60_000;

const TYPE_LABEL: Record<Command["type"], string> = {
  LOCATE: "Locate",
  ALARM_START: "Play alarm",
  ALARM_STOP: "Stop alarm",
};

const STATUS_LABEL: Record<CommandStatus, string> = {
  PENDING: "Sending",
  SENT: "Waiting for phone",
  DELIVERED: "Phone received it",
  DONE: "Done",
  FAILED: "Failed",
  EXPIRED: "No response",
};

/** One sentence about where a command is, written for the owner. */
function describe(c: Command, now: number): string {
  switch (c.status) {
    case "PENDING":
      return "Sending to the phone…";
    case "SENT":
      return "Waiting for the phone to respond. On a weak connection this can take a few minutes.";
    case "DELIVERED":
      return c.type === "LOCATE" ? "The phone got the request and is finding its location…" : "The phone got the request…";
    case "DONE":
      if (c.type === "LOCATE") return `Located ${timeAgo(c.location?.capturedAt ?? c.updatedAt, now)}.`;
      if (c.type === "ALARM_START") return "The alarm is ringing on the phone. It stops by itself after 5 minutes.";
      return "The alarm has stopped.";
    case "FAILED":
      return c.error ?? "The phone couldn't complete this.";
    case "EXPIRED":
      return "The phone didn't respond within 10 minutes. It may be switched off or without internet.";
  }
}

/** Best guess at whether the alarm is ringing right now, from the latest alarm command. */
function alarmState(commands: Command[], now: number): "off" | "starting" | "ringing" {
  const last = commands.find((c) => c.type !== "LOCATE");
  if (!last || last.type !== "ALARM_START") return "off";
  if (isOpen(last)) return "starting";
  if (last.status === "DONE" && now - new Date(last.updatedAt).getTime() < ALARM_AUTO_STOP_MS) return "ringing";
  return "off";
}

export function FindPhonePanel({ device, now }: { device: Device; now: number }) {
  const connected = device.status === "ACTIVE";
  const [sending, setSending] = useState<Command["type"]>();
  const [sendError, setSendError] = useState<string>();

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

  const locations = useResource(() => api.listLocations(device.id, 20).then((r) => r.locations), [device.id]);

  // Refresh the map as soon as a Locate finishes.
  const lastLocateDone = list.find((c) => c.type === "LOCATE" && c.status === "DONE")?.id;
  useEffect(() => {
    if (lastLocateDone) void locations.reload();
  }, [lastLocateDone, locations.reload]);

  async function send(type: Command["type"]) {
    setSending(type);
    setSendError(undefined);
    try {
      const { command } =
        type === "LOCATE"
          ? await api.locate(device.id)
          : await api.alarm(device.id, type === "ALARM_START" ? "start" : "stop");
      commands.setData((prev) => [command, ...(prev ?? []).filter((c) => c.id !== command.id)]);
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(undefined);
    }
  }

  const latestCommand = list[0];
  const locating = list.some((c) => c.type === "LOCATE" && isOpen(c));
  const latest = locations.data?.[0];

  return (
    <section className="card find">
      <div className="find-head">
        <div>
          <h2>Find this phone</h2>
          <p className="muted">
            {connected
              ? "Ask the phone for its location, or make it ring at full volume, even on silent."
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
        </div>
      </div>

      {sendError && <Alert>{sendError}</Alert>}
      {latestCommand && (
        <div className={`cmd-live cmd-live-${latestCommand.status.toLowerCase()}`} role="status" aria-live="polite">
          {isOpen(latestCommand) && <span className="spinner spinner-sm" aria-hidden />}
          <span>
            <strong>{TYPE_LABEL[latestCommand.type]}:</strong> {describe(latestCommand, now)}
          </span>
        </div>
      )}

      {latest ? (
        <>
          <Suspense fallback={<div className="map map-placeholder"><Spinner label="Loading map…" /></div>}>
            <DeviceMap locations={locations.data!} />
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
        </>
      ) : locations.loading ? (
        <Spinner label="Loading locations…" />
      ) : (
        connected && <p className="muted small no-location">No location yet. Press “Locate now” to get the first one.</p>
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

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}
