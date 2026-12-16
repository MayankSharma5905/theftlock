import { useState, type SubmitEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { ApiError } from "../api";
import { useAuth } from "../auth/AuthContext";
import { Alert, Field } from "../components/ui";
import { errorMessage } from "../lib/format";

const MIN_PASSWORD = 8;

export function RegisterPage() {
  const { register } = useAuth();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function validate() {
    const errs: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = "Enter a valid email address";
    if (password.length < MIN_PASSWORD) errs.password = `Use at least ${MIN_PASSWORD} characters`;
    if (confirm !== password) errs.confirm = "Passwords don't match";
    return errs;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const errs = validate();
    setFieldErrors(errs);
    setError(undefined);
    if (Object.keys(errs).length) return;

    setBusy(true);
    try {
      await register(email.trim(), password);
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_TAKEN") {
        setFieldErrors({ email: err.message });
      } else if (err instanceof ApiError && err.details.length) {
        setFieldErrors(err.fieldErrors());
      } else {
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  }

  return (
    <form className="card auth-card" onSubmit={submit} noValidate>
      <h1>Create your account</h1>
      <p className="muted">You'll use it to register your phones and find them if they're lost.</p>
      {error && <Alert>{error}</Alert>}
      <Field
        label="Email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldErrors.email}
        autoFocus
      />
      <Field
        label="Password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        hint={`At least ${MIN_PASSWORD} characters.`}
        error={fieldErrors.password}
      />
      <Field
        label="Confirm password"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        error={fieldErrors.confirm}
      />
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? "Creating account…" : "Create account"}
      </button>
      <p className="auth-switch">
        Already have an account? <Link to="/login" state={location.state} className="link">Sign in</Link>
      </p>
    </form>
  );
}
