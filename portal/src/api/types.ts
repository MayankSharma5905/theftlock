export interface User {
  id: string;
  email: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export type DeviceStatus = "PENDING" | "ACTIVE" | "DISABLED";
export type Connection = "PENDING" | "ONLINE" | "OFFLINE" | "DISABLED";

export interface Device {
  id: string;
  imei: string;
  name: string;
  model: string;
  os: string;
  androidVersion: string;
  status: DeviceStatus;
  connection: Connection;
  lastSeenAt: string | null;
  lastLocation: { lat: number; lng: number; accuracy: number | null; locatedAt: string | null } | null;
  createdAt: string;
}

export interface Enrollment {
  /** Display form, e.g. "K7QM-4XPD". */
  code: string;
  expiresAt: string;
}

export type CommandType = "LOCATE" | "ALARM_START" | "ALARM_STOP";
/** PENDING → SENT (push accepted by Firebase) → DELIVERED (phone got it) → DONE | FAILED. EXPIRED = never finished. */
export type CommandStatus = "PENDING" | "SENT" | "DELIVERED" | "DONE" | "FAILED" | "EXPIRED";

export interface LocationReport {
  id: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  capturedAt: string;
  receivedAt: string;
  commandId: string | null;
}

export interface Command {
  id: string;
  type: CommandType;
  status: CommandStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  location: LocationReport | null;
}

export interface NewDeviceInput {
  imei: string;
  name: string;
  model: string;
  os: string;
  androidVersion: string;
}
