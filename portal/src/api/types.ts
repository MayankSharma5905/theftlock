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

export interface NewDeviceInput {
  imei: string;
  name: string;
  model: string;
  os: string;
  androidVersion: string;
}
