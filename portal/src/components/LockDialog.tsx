import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, type Command, type Device, type LockInfo } from "../api";
import { errorMessage } from "../lib/format";
import { Alert, Field } from "./ui";

/** Matches the server's limit. */
const MAX_MESSAGE = 200;
const DEFAULT_MESSAGE = "This phone is lost. Please call me to return it.";

interface Props {
  device: Device;
  /** What was sent last time, to start from. */
  previous?: LockInfo;
  onClose: () => void;
  onSent: (command: Command) => void;
}

/** Asks what the locked phone should show and which number it may call, then locks it. */
export function LockDialog({ device, previous, onClose, onSent }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();
  const [message, setMessage] = useState(previous?.message ?? DEFAULT_MESSAGE);
  const [phone, setPhone] = useState(previous?.phone ?? "");
  const [phoneError, setPhoneError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const number = phone.replace(/[\s().-]/g, "");
    if (!/^\+?[0-9]{6,15}$/.test(number)) {
      setPhoneError("Enter a valid phone number, e.g. +91 98765 43210");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const { command } = await api.lock(device.id, { message: message.trim(), phone: number });
      onSent(command);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // Escape: let React remove the dialog
        if (!busy) onClose();
      }}
    >
      <form onSubmit={(e) => void submit(e)}>
        <div>
          <h2 id={titleId}>Lock {device.name}</h2>
          <p className="muted">
            The phone locks right away and shows this message with a button that calls your number. To use the phone
            again, unlock it with its own PIN.
          </p>
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="field">
          <label htmlFor={messageId}>Message to show</label>
          <textarea
            id={messageId}
            rows={3}
            required
            maxLength={MAX_MESSAGE}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        <Field
          label="Mobile number to call"
          type="tel"
          autoComplete="tel"
          required
          placeholder="+91 98765 43210"
          hint="Use a number you can answer now, not the lost phone's own number."
          value={phone}
          error={phoneError}
          onChange={(e) => {
            setPhone(e.target.value);
            setPhoneError(undefined);
          }}
        />
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy || !message.trim()}>
            {busy ? "Locking…" : "Lock phone"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
