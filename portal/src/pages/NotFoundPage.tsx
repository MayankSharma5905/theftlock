import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="card empty">
      <h1>Page not found</h1>
      <p className="muted">There's nothing at this address.</p>
      <Link to="/devices" className="btn btn-primary">Go to your devices</Link>
    </div>
  );
}
