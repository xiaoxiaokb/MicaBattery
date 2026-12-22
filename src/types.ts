export type DeviceKind =
  | "iphone"
  | "ipad"
  | "watch"
  | "airpods_left"
  | "airpods_right"
  | "airpods_case"
  | "airpods_max";

export type ConnectionKind = "usb" | "wifi" | "watch_via_iphone" | "ble" | "cached";

export interface BatteryDetails {
  cycle_count?: number;
  health_percent?: number;
  design_capacity?: number;
  nominal_capacity?: number;
  power_watts?: number;
  voltage_v?: number;
  temp_c?: number;
  adapter_watts?: number;
  adapter_desc?: string;
  is_wireless_charge?: boolean;
  eta_full_min?: number | null;
}

export interface BatteryDevice {
  id: string;
  name: string;
  model?: string;
  kind: DeviceKind;
  battery: number | null; // 0..100
  charging: boolean;
  eta_full_min?: number | null;
  connection: ConnectionKind;
  online: boolean;
  wifi_enabled?: boolean | null;
  last_seen: number; // unix seconds
  last_ip?: string | null;
  parent_id?: string | null;
  rssi?: number | null;
  details?: BatteryDetails | null;
}

export interface AirPodsGroupItem {
  isGroup: true;
  id: string; // e.g. "group:airpods:2420"
  name: string;
  model: string;
  online: boolean;
  last_seen: number;
  rssi?: number | null;
  left?: BatteryDevice;
  right?: BatteryDevice;
  case?: BatteryDevice;
}

export type DisplayItem = (BatteryDevice & { isGroup?: false }) | AirPodsGroupItem;

export interface CollectorStatus {
  usbmux_ok: boolean;
  bluetooth_ok: boolean;
  bluetooth_note?: string;
  usb_count: number;
  wifi_count: number;
  error?: string | null;
}

export interface HistoryPoint {
  t: number; // unix seconds
  b: number; // 0..100
  c: number; // 0 or 1 (charging)
}

export interface CollectorPayload {
  type: "snapshot" | "error" | "info";
  timestamp: number;
  devices: BatteryDevice[];
  history?: Record<string, HistoryPoint[]>;
  status: CollectorStatus;
  message?: string;
}

export type ViewMode = "rings" | "list";
export type ThemeMode = "dark" | "light";

export interface WidgetSettings {
  viewMode: ViewMode;
  theme: ThemeMode;
  alwaysOnTop: boolean;
  locked: boolean;
  edgeHide: boolean;
  vibrancy: boolean;
  mergeAirpods: boolean;
  notificationsEnabled: boolean;
  opacity: number; // 0.55 .. 0.96
  demoMode: boolean;
  lowBatteryThreshold: number;
  fullBatteryThreshold: number;
  pollIntervalSec: number;
  aliases: Record<string, string>;
  hiddenIds: string[];
}
