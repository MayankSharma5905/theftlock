import { Routes, Route, Navigate } from "react-router-dom";

// TODO pages: Login, Register, DeviceList, AddDevice (shows code + QR), DeviceDetail (map, Locate Now, Play Alarm)
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<h1>TheftLock</h1>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
