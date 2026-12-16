import { QRCodeSVG } from "qrcode.react";
import type { Enrollment } from "../api";
import { useNow } from "../hooks/useNow";
import { formatCountdown } from "../lib/format";
import { CopyButton } from "./ui";

/** What the Android app's QR scanner reads. See docs/api.md. */
export function enrollmentQrValue(code: string) {
  return `theftlock://enroll?code=${encodeURIComponent(code)}`;
}

interface Props {
  enrollment: Enrollment;
  onNewCode(): void;
  busy: boolean;
}

export function EnrollmentPanel({ enrollment, onNewCode, busy }: Props) {
  const now = useNow(1000);
  const remaining = new Date(enrollment.expiresAt).getTime() - now;
  const expired = remaining <= 0;
  const apkUrl = import.meta.env.VITE_APK_URL;

  return (
    <section className="card enroll" aria-labelledby="enroll-title">
      <div className="enroll-code-side">
        <h2 id="enroll-title">Connect the phone</h2>

        <ol className="steps">
          <li>
            Install the TheftLock app on this phone.{" "}
            {apkUrl ? (
              <a href={apkUrl} className="link">Download the app</a>
            ) : (
              <span className="muted">(Download link not set up yet.)</span>
            )}
          </li>
          <li>Open the app and enter this code, or scan the QR code.</li>
          <li>Keep this page open. It updates by itself when the phone connects.</li>
        </ol>

        <div className={`code-box${expired ? " code-expired" : ""}`}>
          <span className="code" aria-label={`Enrollment code ${enrollment.code.split("").join(" ")}`}>
            {enrollment.code}
          </span>
          {!expired && <CopyButton text={enrollment.code} />}
        </div>

        {expired ? (
          <p className="code-meta">
            This code has expired.{" "}
            <button type="button" className="btn btn-primary btn-sm" onClick={onNewCode} disabled={busy}>
              {busy ? "Creating…" : "Get a new code"}
            </button>
          </p>
        ) : (
          <p className="code-meta">
            Expires in <strong className="tabular">{formatCountdown(remaining)}</strong>. Works once.{" "}
            <button type="button" className="btn btn-link" onClick={onNewCode} disabled={busy}>
              {busy ? "Creating…" : "Get a new code"}
            </button>
          </p>
        )}
      </div>

      <div className={`enroll-qr${expired ? " qr-expired" : ""}`} aria-hidden={expired}>
        <QRCodeSVG value={enrollmentQrValue(enrollment.code)} size={168} marginSize={2} level="M" title="Enrollment QR code" />
      </div>
    </section>
  );
}
