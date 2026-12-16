import { useState, type ChangeEvent, type SubmitEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, type NewDeviceInput } from "../api";
import { Alert, Field } from "../components/ui";
import { errorMessage } from "../lib/format";
import { cleanImei, isValidImei } from "../lib/imei";

type Errors = Partial<Record<keyof NewDeviceInput, string>>;

const EMPTY: NewDeviceInput = { name: "", imei: "", model: "", os: "Android", androidVersion: "" };

export function AddDevicePage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<NewDeviceInput>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const set = (key: keyof NewDeviceInput) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  function validate(): Errors {
    const errs: Errors = {};
    if (!form.name.trim()) errs.name = "Give the device a name";
    const imei = cleanImei(form.imei);
    if (!/^\d{15}$/.test(imei)) errs.imei = "IMEI is 15 digits";
    else if (!isValidImei(imei)) errs.imei = "This IMEI isn't valid. Check for a typo.";
    if (!form.model.trim()) errs.model = "Enter the phone model";
    if (!form.os.trim()) errs.os = "Enter the operating system";
    if (!form.androidVersion.trim()) errs.androidVersion = "Enter the Android version";
    return errs;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const errs = validate();
    setErrors(errs);
    setError(undefined);
    if (Object.keys(errs).length) return;

    setBusy(true);
    try {
      const { device, enrollment } = await api.createDevice({
        name: form.name.trim(),
        imei: cleanImei(form.imei),
        model: form.model.trim(),
        os: form.os.trim(),
        androidVersion: form.androidVersion.trim(),
      });
      navigate(`/devices/${device.id}`, { state: { enrollment } });
    } catch (err) {
      if (err instanceof ApiError && err.code === "DEVICE_EXISTS") setErrors({ imei: err.message });
      else if (err instanceof ApiError && err.details.length) setErrors(err.fieldErrors());
      else setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <p className="breadcrumb"><Link to="/devices" className="link">← Devices</Link></p>
      <div className="page-head">
        <div>
          <h1>Add a device</h1>
          <p className="muted">Enter the phone's details. Next you'll get a code to enter in the app on that phone.</p>
        </div>
      </div>

      <form className="card form-card" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Device name" placeholder="e.g. My Pixel" value={form.name} onChange={set("name")} error={errors.name} maxLength={80} autoFocus />
        <Field
          label="IMEI"
          inputMode="numeric"
          autoComplete="off"
          placeholder="15 digits"
          value={form.imei}
          onChange={set("imei")}
          error={errors.imei}
          hint={<>Dial <kbd>*#06#</kbd> on the phone to see it. On dual-SIM phones, use IMEI 1.</>}
          maxLength={24}
        />
        <div className="field-row">
          <Field label="Model" placeholder="e.g. Pixel 8, Galaxy S24" value={form.model} onChange={set("model")} error={errors.model} maxLength={80} />
          <Field label="Operating system" value={form.os} onChange={set("os")} error={errors.os} maxLength={40} />
          <Field
            label="Android version"
            placeholder="e.g. 15"
            value={form.androidVersion}
            onChange={set("androidVersion")}
            error={errors.androidVersion}
            hint="Settings → About phone"
            maxLength={20}
          />
        </div>
        <div className="form-actions">
          <Link to="/devices" className="btn btn-ghost">Cancel</Link>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Adding…" : "Add device"}</button>
        </div>
      </form>
    </>
  );
}
