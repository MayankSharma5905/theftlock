import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import type { Battery, Connection } from "../api";
import { formatDateTime, timeAgo } from "../lib/format";

/** At or below these levels the badge turns red / amber. */
const BATTERY_LOW = 15;
const BATTERY_WARN = 30;

/**
 * Battery level as the phone last reported it. Shown muted when the phone is
 * offline, since the real level may have dropped since then.
 */
export function BatteryBadge({ battery, stale, now }: { battery: Battery; stale: boolean; now: number }) {
  const { level, charging } = battery;
  const tone = stale ? "stale" : charging ? "charging" : level <= BATTERY_LOW ? "low" : level <= BATTERY_WARN ? "warn" : "ok";
  const description = `Battery ${level}%${charging ? ", charging" : ""}. Reported ${timeAgo(battery.updatedAt, now)} (${formatDateTime(battery.updatedAt)}).`;
  return (
    <span className={`battery battery-${tone}`} title={description} aria-label={description} role="img">
      <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden>
        <rect x="0.75" y="0.75" width="18" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="19.75" y="3.75" width="1.75" height="4.5" rx="0.75" fill="currentColor" />
        {/* Inner width 14.5 = full; a sliver stays visible at 0% so the icon never looks broken. */}
        <rect x="2.5" y="2.5" width={Math.max(level, 4) * 0.145} height="7" rx="1" fill="currentColor" />
      </svg>
      <span className="tabular">{level}%</span>
      {charging && (
        <svg width="9" height="12" viewBox="0 0 9 12" aria-hidden>
          <path d="M5.6 0.5 0.8 6.8h3.3L3.2 11.5 8.2 5H4.9l0.7-4.5Z" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}

const CONNECTION_LABEL: Record<Connection, string> = {
  PENDING: "Waiting for app",
  ONLINE: "Online",
  OFFLINE: "Offline",
  DISABLED: "Disabled",
};

export function StatusBadge({ connection }: { connection: Connection }) {
  return (
    <span className={`badge badge-${connection.toLowerCase()}`}>
      <span className="badge-dot" aria-hidden />
      {CONNECTION_LABEL[connection]}
    </span>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string;
}

export function Field({ label, hint, error, ...input }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={`field${error ? " field-invalid" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined}
        {...input}
      />
      {hint && !error && <p id={hintId} className="field-hint">{hint}</p>}
      {error && <p id={errorId} className="field-error">{error}</p>}
    </div>
  );
}

export function Alert({ kind = "error", children }: { kind?: "error" | "success" | "info"; children: ReactNode }) {
  return (
    <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard blocked; the code is still visible to copy by hand */
        }
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}
