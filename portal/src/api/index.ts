import { http } from "./client";
import type { AuthResponse, Command, Device, Enrollment, LocationReport, LockInfo, NewDeviceInput, User } from "./types";

export { ApiError, tokenStore, onSessionExpired, TOKEN_STORAGE_KEYS } from "./client";
export type * from "./types";

export const api = {
  register: (email: string, password: string) => http.post<AuthResponse>("/auth/register", { email, password }),
  login: (email: string, password: string) => http.post<AuthResponse>("/auth/login", { email, password }),
  me: () => http.get<{ user: User }>("/auth/me"),
  logout: (refreshToken: string) => http.post<void>("/auth/logout", { refreshToken }),
  logoutAll: () => http.post<void>("/auth/logout-all"),

  listDevices: () => http.get<{ devices: Device[] }>("/devices"),
  getDevice: (id: string) => http.get<{ device: Device }>(`/devices/${encodeURIComponent(id)}`),
  createDevice: (input: NewDeviceInput) => http.post<{ device: Device; enrollment: Enrollment }>("/devices", input),
  newEnrollmentCode: (id: string) =>
    http.post<{ enrollment: Enrollment }>(`/devices/${encodeURIComponent(id)}/enrollment-code`),

  locate: (id: string) => http.post<{ command: Command }>(`/devices/${encodeURIComponent(id)}/locate`),
  alarm: (id: string, action: "start" | "stop") =>
    http.post<{ command: Command }>(`/devices/${encodeURIComponent(id)}/alarm`, { action }),
  tracking: (id: string, action: "start" | "stop") =>
    http.post<{ command: Command; trackingUntil: string | null }>(`/devices/${encodeURIComponent(id)}/tracking`, { action }),
  lock: (id: string, info: LockInfo) =>
    http.post<{ command: Command }>(`/devices/${encodeURIComponent(id)}/lock`, info),
  listCommands: (id: string, limit = 10) =>
    http.get<{ commands: Command[] }>(`/devices/${encodeURIComponent(id)}/commands?limit=${limit}`),
  listLocations: (id: string, limit = 20) =>
    http.get<{ locations: LocationReport[] }>(`/devices/${encodeURIComponent(id)}/locations?limit=${limit}`),
};
