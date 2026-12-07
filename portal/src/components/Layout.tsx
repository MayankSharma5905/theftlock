import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { Alert, Spinner } from "./ui";

function Logo() {
  return (
    <Link to="/devices" className="logo">
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
        <path
          d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="11" r="2.5" fill="currentColor" />
      </svg>
      TheftLock
    </Link>
  );
}

/** Shell for signed-in pages. Sends signed-out visitors to /login. */
export function AppLayout() {
  const { state, logout, retry } = useAuth();
  const location = useLocation();

  if (state.status === "loading") return <Spinner />;
  if (state.status === "unreachable") {
    return (
      <main className="auth-page">
        <div className="card auth-card">
          <Alert>{state.message}</Alert>
          <button className="btn btn-primary" onClick={retry}>Try again</button>
        </div>
      </main>
    );
  }
  if (state.status === "signedOut") {
    return <Navigate to="/login" replace state={{ from: location.pathname, reason: state.reason }} />;
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Logo />
          <nav className="topnav">
            <NavLink to="/devices" end>Devices</NavLink>
          </nav>
          <div className="topbar-user">
            <span className="muted" title={state.user.email}>{state.user.email}</span>
            <button className="btn btn-ghost btn-sm" onClick={logout}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </>
  );
}

/**
 * Shell for /login and /register. Once signed in, sends the visitor back to
 * the page they were trying to open, or to their devices.
 */
export function AuthLayout() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === "loading") return <Spinner />;
  if (state.status === "signedIn") {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from !== "/login" && from !== "/register" ? from : "/devices"} replace />;
  }
  return (
    <main className="auth-page">
      <div className="auth-brand"><Logo /></div>
      <Outlet />
    </main>
  );
}
