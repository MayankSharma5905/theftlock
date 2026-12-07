import { useState, type SubmitEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { Alert, Field } from "../components/ui";
import { errorMessage } from "../lib/format";

export function LoginPage() {
  const { login } = useAuth();
  const location = useLocation();
  const expired = (location.state as { reason?: string } | null)?.reason === "expired";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(email, password);
      // AuthLayout redirects once signed in.
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="card auth-card" onSubmit={submit} noValidate>
      <h1>Sign in</h1>
      {expired && !error && <Alert kind="info">Your session expired. Please sign in again.</Alert>}
      {error && <Alert>{error}</Alert>}
      <Field label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      <Field
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <button className="btn btn-primary btn-block" disabled={busy || !email || !password}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
      <p className="auth-switch">
        New to TheftLock? <Link to="/register" state={location.state} className="link">Create an account</Link>
      </p>
    </form>
  );
}
