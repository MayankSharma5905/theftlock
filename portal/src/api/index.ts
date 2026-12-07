import { http } from "./client";
import type { AuthResponse, Device, Enrollment, NewDeviceInput, User } from "./types";

export { ApiError, tokenStore, onSessionExpired } from "./client";
export type * from "./types";

export const api = {
  register: (email: string, password: string) => http.post<AuthResponse>("/auth/register", { email, password }),
  login: (email: string, password: string) => http.post<AuthResponse>("/auth/login", { email, password }),
  me: () => http.get<{ user: User }>("/auth/me"),

  listDevices: () => http.get<{ devices: Device[] }>("/devices"),
  getDevice: (id: string) => http.get<{ device: Device }>(`/devices/${encodeURIComponent(id)}`),
  createDevice: (input: NewDeviceInput) => http.post<{ device: Device; enrollment: Enrollment }>("/devices", input),
  newEnrollmentCode: (id: string) =>
    http.post<{ enrollment: Enrollment }>(`/devices/${encodeURIComponent(id)}/enrollment-code`),
};
