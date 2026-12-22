import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import {
  BLE_ICON,
  BOLT_ICON,
  UI_ICONS,
  USB_ICON,
  WIFI_ICON,
  getDeviceIcon,
} from "./icons";
import type {
  AirPodsGroupItem,
  BatteryDevice,
  CollectorPayload,
  ConnectionKind,
  DisplayItem,
  HistoryPoint,
  WidgetSettings,
} from "./types";

const SETTINGS_KEY = "mica_battery_settings_v1";
const LEGACY_SETTINGS_KEY = "apple_battery_widget_settings_v2";

const DEFAULT_SETTINGS: WidgetSettings = {
  viewMode: "list",
  theme: "dark",
  alwaysOnTop: true,
  locked: false,
  edgeHide: false,
  vibrancy: true,
  mergeAirpods: true,
  notificationsEnabled: true,
  opacity: 0.82,
  demoMode: false,
  lowBatteryThreshold: 20,
  fullBatteryThreshold: 100,
  pollIntervalSec: 5,
  aliases: {},
  hiddenIds: [],
};

function loadSettings(): WidgetSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY) || localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(s: WidgetSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

function getDemoDevices(): BatteryDevice[] {
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      id: "demo-iphone",
      name: "iPhone",
      model: "iPhone 16 Pro",
      kind: "iphone",
      battery: 86,
      charging: true,
      eta_full_min: 19,
      connection: "wifi",
      online: true,
      wifi_enabled: true,
      last_seen: now,
      last_ip: "192.168.1.80",
      details: {
        cycle_count: 215,
        health_percent: 98.4,
        design_capacity: 3582,
        nominal_capacity: 3525,
        power_watts: 18.6,
        voltage_v: 4.32,
        adapter_watts: 20,
        adapter_desc: "pd charger",
        is_wireless_charge: false,
      },
    },
    {
      id: "demo-watch",
      name: "Apple Watch",
      model: "Apple Watch Series 10",
      kind: "watch",
      battery: 64,
      charging: false,
      connection: "watch_via_iphone",
      online: true,
      last_seen: now,
    },
    {
      id: "demo-ipad",
      name: "iPad Pro",
      model: "iPad Pro M4",
      kind: "ipad",
      battery: 72,
      charging: false,
      connection: "wifi",
      online: true,
      wifi_enabled: true,
      last_seen: now,
      details: {
        cycle_count: 68,
        health_percent: 100,
        power_watts: -3.2,
        voltage_v: 3.98,
      },
    },
    {
      id: "ble:2420:left",
      name: "AirPods Pro 2 左",
      model: "AirPods Pro 2",
      kind: "airpods_left",
      battery: 100,
      charging: true,
      connection: "ble",
      online: true,
      last_seen: now,
      rssi: -42,
    },
    {
      id: "ble:2420:right",
      name: "AirPods Pro 2 右",
      model: "AirPods Pro 2",
      kind: "airpods_right",
      battery: 100,
      charging: true,
      connection: "ble",
      online: true,
      last_seen: now,
      rssi: -42,
    },
    {
      id: "ble:2420:case",
      name: "充电盒",
      model: "AirPods Pro 2",
      kind: "airpods_case",
      battery: 40,
      charging: true,
      connection: "ble",
      online: true,
      last_seen: now,
      rssi: -42,
    },
  ];
}

function getRingColor(battery: number | null, charging: boolean, threshold: number): string {
  if (battery === null) return "var(--text-muted)";
  if (charging) return "var(--green)";
  if (battery <= threshold) return "var(--red)";
  if (battery <= 30) return "var(--amber)";
  return "var(--green)";
}

function getConnLabel(conn: ConnectionKind, online: boolean): { icon: string; text: string } {
  if (!online) return { icon: "", text: "缓存" };
  switch (conn) {
    case "usb":
      return { icon: USB_ICON, text: "USB" };
    case "wifi":
      return { icon: WIFI_ICON, text: "Wi-Fi" };
    case "watch_via_iphone":
      return { icon: WIFI_ICON, text: "经iPhone" };
    case "ble":
      return { icon: BLE_ICON, text: "蓝牙" };
    default:
      return { icon: "", text: "缓存" };
  }
}

function formatAge(unixSeconds: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  if (diff < 20) return "刚刚更新";
  if (diff < 60) return `${diff}秒前`;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  return `${hours}小时前`;
}

function formatClock(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatEta(minutes: number | null | undefined, compact = false): string | null {
  if (minutes === null || minutes === undefined) return null;
  if (minutes <= 0) return "已充满";
  if (minutes < 60) return compact ? `约${minutes}分` : `约 ${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return compact ? `约${h}小时` : `约 ${h} 小时`;
  return compact ? `约${h}h${m}m` : `约 ${h} 小时 ${m} 分`;
}

function getDemoHistory(deviceId: string): HistoryPoint[] {
  const now = Math.floor(Date.now() / 1000);
  const pts: HistoryPoint[] = [];
  const curve =
    deviceId === "demo-iphone"
      ? [95, 92, 87, 81, 74, 68, 61, 55, 49, 44, 58, 72, 86]
      : deviceId === "demo-watch"
      ? [98, 94, 90, 86, 82, 79, 76, 73, 70, 68, 66, 65, 64]
      : [88, 86, 84, 81, 79, 78, 76, 75, 74, 73, 72, 72, 72];
  for (let i = 0; i < curve.length; i++) {
    const t = now - (curve.length - 1 - i) * 7200;
    const prev = i > 0 ? curve[i - 1] : curve[i];
    pts.push({ t, b: curve[i], c: curve[i] > prev ? 1 : 0 });
  }
  return pts;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDisplayItems(devices: BatteryDevice[], mergeAirpods: boolean): DisplayItem[] {
  if (!mergeAirpods) return devices;

  const result: DisplayItem[] = [];
  const podGroups = new Map<string, AirPodsGroupItem>();

  for (const dev of devices) {
    if (
      dev.kind === "airpods_left" ||
      dev.kind === "airpods_right" ||
      dev.kind === "airpods_case"
    ) {
      // Group key by model prefix from id "ble:2420:left" -> "2420"
      const parts = dev.id.split(":");
      const modelKey = parts.length >= 2 && parts[0] === "ble" ? parts[1] : dev.model || "airpods";
      const groupId = `group:airpods:${modelKey}`;
      let grp = podGroups.get(groupId);
      if (!grp) {
        grp = {
          isGroup: true,
          id: groupId,
          name: dev.model || "AirPods",
          model: dev.model || "AirPods",
          online: dev.online,
          last_seen: dev.last_seen,
          rssi: dev.rssi,
        };
        podGroups.set(groupId, grp);
        result.push(grp);
      }
      if (dev.kind === "airpods_left") grp.left = dev;
      if (dev.kind === "airpods_right") grp.right = dev;
      if (dev.kind === "airpods_case") grp.case = dev;
      grp.online = grp.online || dev.online;
      grp.last_seen = Math.max(grp.last_seen, dev.last_seen);
      if (dev.rssi !== undefined && dev.rssi !== null) grp.rssi = dev.rssi;
    } else {
      result.push(dev);
    }
  }

  return result;
}

class BatteryWidgetApp {
  private root: HTMLElement;
  private settings: WidgetSettings;
  private payload: CollectorPayload | null = null;
  private selectedId: string | null = null;
  private showSettings = false;
  private detailJustOpened = false;
  private refreshing = false;
  private toastText = "";
  private toastTimer: number | null = null;
  private dockedEdge: "left" | "right" | "none" = "none";
  private isCollapsed = false;
  private collapseTimer: number | null = null;
  private notifiedLow = new Set<string>();
  private notifiedFull = new Set<string>();
  private alertsInitialized = false;
  private isTauri = Boolean(
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = loadSettings();
    this.applyTheme();
    this.render();
    this.initBackend();
    this.setupEdgeHoverListeners();

    window.setInterval(() => {
      if (document.activeElement?.id !== "alias-input") {
        this.render();
      }
    }, 15000);
  }

  private getDisplayName(item: { id: string; name: string }): string {
    const custom = this.settings.aliases?.[item.id]?.trim();
    return custom || item.name;
  }

  private isItemHidden(id: string): boolean {
    return (this.settings.hiddenIds || []).includes(id);
  }

  private syncTrayTooltip(items: DisplayItem[]): void {
    if (!this.isTauri) return;
    if (items.length === 0) {
      void invoke("update_tray_tooltip", { text: "MicaBattery · 等待连接苹果设备" });
      return;
    }
    const lines: string[] = [];
    for (const it of items) {
      const name = this.getDisplayName(it);
      if (it.isGroup) {
        const l = it.left?.battery ?? "--";
        const r = it.right?.battery ?? "--";
        const c = it.case?.battery ?? "--";
        const bolt = it.case?.charging ? "⚡" : "";
        lines.push(`${name} ${l}/${r}/${c}%${bolt}`);
      } else {
        const pct = it.battery !== null ? `${it.battery}%` : "--";
        const bolt = it.charging ? "⚡" : "";
        const eta =
          it.online && it.charging && it.battery !== null && it.battery < 100
            ? formatEta(it.eta_full_min, true)
            : null;
        lines.push(`${name} ${pct}${bolt}${eta ? `(${eta})` : ""}`);
      }
    }
    void invoke("update_tray_tooltip", { text: `MicaBattery\n${lines.join("\n")}` });
  }

  private syncTrayChecks(): void {
    if (!this.isTauri) return;
    void invoke("sync_tray_checks", {
      checks: {
        rings_view: this.settings.viewMode === "rings",
        merge_airpods: this.settings.mergeAirpods,
        dark_theme: this.settings.theme === "dark",
        vibrancy: this.settings.vibrancy,
        always_on_top: this.settings.alwaysOnTop,
        locked: this.settings.locked,
        edge_hide: this.settings.edgeHide,
        notifications_enabled: this.settings.notificationsEnabled,
      },
    });
  }

  private applyTheme(): void {
    document.documentElement.setAttribute("data-theme", this.settings.theme);
    document.documentElement.setAttribute(
      "data-vibrancy",
      this.settings.vibrancy ? "true" : "false"
    );
    document.documentElement.style.setProperty(
      "--widget-opacity",
      String(this.settings.opacity)
    );
    if (this.isTauri) {
      void invoke("set_vibrancy", {
        enabled: this.settings.vibrancy,
        theme: this.settings.theme,
        opacity: this.settings.opacity,
      });
    }
    this.syncTrayChecks();
  }

  private showToast(text: string): void {
    this.toastText = text;
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = "";
      this.render();
    }, 3500);
    this.render();
  }

  private setupEdgeHoverListeners(): void {
    document.addEventListener("mouseleave", () => {
      if (!this.isTauri || !this.settings.edgeHide || this.dockedEdge === "none") return;
      if (this.collapseTimer) window.clearTimeout(this.collapseTimer);
      this.collapseTimer = window.setTimeout(async () => {
        this.isCollapsed = true;
        this.render();
        try {
          await invoke("set_edge_collapsed", { collapsed: true, edge: this.dockedEdge });
        } catch {
          // ignore
        }
      }, 550);
    });

    document.addEventListener("mouseenter", async () => {
      if (this.collapseTimer) {
        window.clearTimeout(this.collapseTimer);
        this.collapseTimer = null;
      }
      if (this.isCollapsed && this.isTauri) {
        this.isCollapsed = false;
        this.render();
        try {
          await invoke("set_edge_collapsed", { collapsed: false, edge: this.dockedEdge });
        } catch {
          // ignore
        }
      }
    });
  }

  private checkBatteryAlerts(devices: BatteryDevice[]): void {
    if (!this.isTauri || !this.settings.notificationsEnabled || this.settings.demoMode) return;

    // On the first live snapshot after app launch, mark already-full devices as notified
    // so restarting the widget doesn't immediately spam full-charge toasts.
    if (!this.alertsInitialized) {
      this.alertsInitialized = true;
      for (const d of devices) {
        if (d.charging && d.battery !== null && d.battery >= this.settings.fullBatteryThreshold) {
          this.notifiedFull.add(d.id);
        }
      }
      return;
    }

    for (const d of devices) {
      if (!d.online || d.battery === null) continue;
      if (this.isItemHidden(d.id)) continue;
      if (
        (d.kind === "airpods_left" || d.kind === "airpods_right" || d.kind === "airpods_case") &&
        this.isItemHidden(`group:airpods:${d.id.split(":")[1] || ""}`)
      ) {
        continue;
      }

      const displayName = this.getDisplayName(d);

      // Low battery alert (applies to all devices including earbuds while worn)
      if (!d.charging && d.battery <= this.settings.lowBatteryThreshold) {
        if (!this.notifiedLow.has(d.id)) {
          this.notifiedLow.add(d.id);
          void invoke("send_notification", {
            title: `${displayName} 电量低 (${d.battery}%)`,
            body: "请及时充电，避免设备关机。",
          });
        }
      } else if (d.charging || d.battery >= this.settings.lowBatteryThreshold + 5) {
        this.notifiedLow.delete(d.id);
      }

      // Full charge alert: exclude left/right earbuds sitting inside the charging case
      if (d.kind === "airpods_left" || d.kind === "airpods_right") {
        continue;
      }

      if (d.charging && d.battery >= this.settings.fullBatteryThreshold) {
        if (!this.notifiedFull.has(d.id)) {
          this.notifiedFull.add(d.id);
          void invoke("send_notification", {
            title: `${displayName} 已充满 (${d.battery}%)`,
            body: "电量已充满，可以拔掉电源啦。",
          });
        }
      } else if (!d.charging || d.battery <= this.settings.fullBatteryThreshold - 5) {
        this.notifiedFull.delete(d.id);
      }
    }
  }

  private async initBackend(): Promise<void> {
    if (!this.isTauri) return;

    try {
      await getCurrentWindow().setAlwaysOnTop(this.settings.alwaysOnTop);
      await invoke("set_poll_interval", { seconds: this.settings.pollIntervalSec });
      const edge = await invoke<string>("detect_docked_edge");
      if (edge === "left" || edge === "right") this.dockedEdge = edge;
    } catch {
      // ignore
    }

    await listen<CollectorPayload>("battery-snapshot", (event) => {
      this.payload = event.payload;
      this.refreshing = false;
      if (event.payload.devices.length > 0 && this.settings.demoMode) {
        this.settings.demoMode = false;
        saveSettings(this.settings);
      }
      this.checkBatteryAlerts(event.payload.devices);
      // Do not clobber the alias text input while the user is actively typing
      if (document.activeElement?.id !== "alias-input") {
        this.render();
        void this.syncWindowHeight();
      } else {
        this.syncTrayTooltip(this.getDisplayItems());
      }
    });

    await listen<string>("collector-log", (event) => {
      if (event.payload) this.showToast(event.payload);
    });

    await listen<string>("tray-action", (event) => {
      switch (event.payload) {
        case "toggle-view":
          this.toggleViewMode();
          break;
        case "toggle-merge-airpods":
          this.settings.mergeAirpods = !this.settings.mergeAirpods;
          saveSettings(this.settings);
          this.syncTrayChecks();
          this.selectedId = null;
          this.showToast(
            this.settings.mergeAirpods ? "已开启 AirPods 三合一紧凑显示" : "已拆分为独立耳机卡片"
          );
          void this.syncWindowHeight();
          break;
        case "toggle-theme":
          this.toggleTheme();
          break;
        case "toggle-vibrancy":
          this.settings.vibrancy = !this.settings.vibrancy;
          saveSettings(this.settings);
          this.applyTheme();
          this.showToast(
            this.settings.vibrancy ? "已开启 Win11 原生毛玻璃" : "已切换为半透明纯色底"
          );
          break;
        case "toggle-pin":
          void this.togglePin();
          break;
        case "toggle-lock":
          this.toggleLock();
          break;
        case "toggle-edge-hide":
          void this.toggleEdgeHide();
          break;
        case "toggle-notify":
          this.settings.notificationsEnabled = !this.settings.notificationsEnabled;
          saveSettings(this.settings);
          this.syncTrayChecks();
          this.showToast(
            this.settings.notificationsEnabled ? "已开启低电量与充满通知" : "已关闭电量通知提醒"
          );
          break;
        case "open-settings":
          this.showSettings = true;
          this.selectedId = null;
          this.detailJustOpened = true;
          this.render();
          void this.syncWindowHeight();
          break;
        case "refresh":
          void this.triggerRefresh();
          break;
      }
    });

    try {
      const latest = await invoke<CollectorPayload | null>("get_latest_snapshot");
      if (latest) {
        this.payload = latest;
        this.render();
        void this.syncWindowHeight();
      }
    } catch {
      // ignore
    }
  }

  private getActiveDevices(): BatteryDevice[] {
    if (this.settings.demoMode) return getDemoDevices();
    return this.payload?.devices ?? [];
  }

  private getDisplayItems(): DisplayItem[] {
    const built = buildDisplayItems(this.getActiveDevices(), this.settings.mergeAirpods);
    if (this.settings.demoMode) return built;
    return built.filter((it) => !this.isItemHidden(it.id));
  }

  private async syncWindowHeight(): Promise<void> {
    if (!this.isTauri || this.isCollapsed) return;
    const items = this.getDisplayItems();
    const drawerEl = this.root.querySelector<HTMLElement>(".detail-drawer");
    const hasDrawer = Boolean(drawerEl);
    const detailExtra = drawerEl ? Math.ceil(drawerEl.offsetHeight) + 14 : 0;

    let width = 348;
    let height = 210;

    if (items.length === 0) {
      width = 334;
      height = 190 + detailExtra;
    } else if (this.settings.viewMode === "rings") {
      // Account for merged AirPods spanning 2 grid slots
      const slotCount = items.reduce((acc, it) => acc + (it.isGroup ? 2 : 1), 0);
      const cols = slotCount <= 2 ? 2 : slotCount === 3 ? 3 : slotCount >= 5 ? 4 : 2;
      const rows = Math.ceil(slotCount / cols);
      width = cols === 4 ? 386 : cols === 3 ? 316 : 264;
      if (hasDrawer) width = Math.max(width, 344);
      height = Math.min(720, 86 + rows * 124 + detailExtra);
    } else {
      width = 348;
      let rowsHeight = 0;
      for (const it of items) {
        rowsHeight += it.isGroup ? 76 : 55;
      }
      height = Math.min(720, 92 + rowsHeight + detailExtra);
    }

    try {
      await getCurrentWindow().setSize(new LogicalSize(width, height));
    } catch {
      // ignore
    }
  }

  private toggleViewMode(): void {
    this.settings.viewMode = this.settings.viewMode === "rings" ? "list" : "rings";
    saveSettings(this.settings);
    this.syncTrayChecks();
    this.render();
    void this.syncWindowHeight();
  }

  private toggleTheme(): void {
    this.settings.theme = this.settings.theme === "dark" ? "light" : "dark";
    saveSettings(this.settings);
    this.applyTheme();
    this.render();
  }

  private toggleLock(): void {
    this.settings.locked = !this.settings.locked;
    saveSettings(this.settings);
    this.syncTrayChecks();
    this.showToast(this.settings.locked ? "位置已锁定（防止误拖）" : "位置已解锁（可拖动）");
  }

  private async toggleEdgeHide(): Promise<void> {
    this.settings.edgeHide = !this.settings.edgeHide;
    saveSettings(this.settings);
    this.syncTrayChecks();
    if (this.isTauri) {
      if (this.settings.edgeHide) {
        const edge = await invoke<string>("snap_to_screen_edge");
        this.dockedEdge = edge === "left" || edge === "right" ? edge : "none";
        this.showToast(
          this.dockedEdge === "none"
            ? "已开启贴边隐藏：把小组件拖到屏幕左/右边缘即可生效"
            : "已开启贴边隐藏（鼠标移开自动收起）"
        );
      } else {
        this.isCollapsed = false;
        await invoke("set_edge_collapsed", { collapsed: false, edge: this.dockedEdge });
        this.showToast("已关闭贴边自动隐藏");
      }
    }
  }

  private async togglePin(): Promise<void> {
    this.settings.alwaysOnTop = !this.settings.alwaysOnTop;
    saveSettings(this.settings);
    this.syncTrayChecks();
    if (this.isTauri) {
      try {
        await getCurrentWindow().setAlwaysOnTop(this.settings.alwaysOnTop);
      } catch {
        // ignore
      }
    }
    this.render();
  }

  private async triggerRefresh(): Promise<void> {
    this.refreshing = true;
    this.render();
    if (this.isTauri) {
      try {
        await invoke("request_refresh");
      } catch {
        this.refreshing = false;
      }
    } else {
      window.setTimeout(() => {
        this.refreshing = false;
        this.render();
      }, 600);
    }
  }

  private async enableWifiForUsbDevice(udid: string): Promise<void> {
    if (!this.isTauri) return;
    this.showToast("正在开启 Wi-Fi 无线读取...");
    try {
      await invoke("enable_wifi_sync", { udid });
    } catch (e) {
      this.showToast(`开启失败: ${String(e)}`);
    }
  }

  private async removeSelectedDevice(id: string): Promise<void> {
    if (!this.isTauri) return;
    this.selectedId = null;
    try {
      await invoke("remove_device", { id });
      this.showToast("已移除该设备缓存");
    } catch {
      // ignore
    }
    this.render();
    void this.syncWindowHeight();
  }

  private renderMiniRing(label: string, dev?: BatteryDevice): string {
    const r = 17.5;
    const c = 2 * Math.PI * r;
    const bat = dev?.battery ?? null;
    const pct = bat === null ? 0 : Math.max(0, Math.min(100, bat));
    const offset = c * (1 - pct / 100);
    const color = getRingColor(bat, Boolean(dev?.charging), this.settings.lowBatteryThreshold);

    return `
      <div class="mini-ring-item">
        <div class="mini-ring-wrap">
          <svg class="mini-ring-svg" viewBox="0 0 44 44">
            <circle class="ring-track" cx="22" cy="22" r="${r}" />
            <circle class="ring-progress" cx="22" cy="22" r="${r}"
              style="--ring-color:${color}; stroke-dasharray:${c.toFixed(2)}; stroke-dashoffset:${offset.toFixed(2)};" />
          </svg>
          <span class="mini-ring-label">${label}</span>
        </div>
        <div class="mini-ring-pct">
          ${dev?.charging ? `<span class="mini-bolt">${BOLT_ICON}</span>` : ""}
          <span>${bat !== null ? `${bat}%` : "--"}</span>
        </div>
      </div>
    `;
  }

  private renderAirPodsGroupRing(grp: AirPodsGroupItem): string {
    const selected = this.selectedId === grp.id ? "selected" : "";
    const offline = grp.online ? "" : "offline";
    const conn = getConnLabel("ble", grp.online);

    return `
      <div class="ring-card airpods-group-ring ${offline} ${selected}" data-select-id="${escapeHtml(grp.id)}">
        <div class="airpods-group-head">
          <span>${escapeHtml(this.getDisplayName(grp))}</span>
          <span class="conn-pill">${conn.icon}${conn.text}</span>
        </div>
        <div class="airpods-mini-rings">
          ${this.renderMiniRing("左", grp.left)}
          ${this.renderMiniRing("右", grp.right)}
          ${this.renderMiniRing("盒", grp.case)}
        </div>
      </div>
    `;
  }

  private renderAirPodsGroupList(grp: AirPodsGroupItem): string {
    const selected = this.selectedId === grp.id ? "selected" : "";
    const offline = grp.online ? "" : "offline";
    const conn = getConnLabel("ble", grp.online);

    const renderPill = (tag: string, dev?: BatteryDevice) => {
      const bat = dev?.battery ?? null;
      const pct = bat === null ? 0 : Math.max(0, Math.min(100, bat));
      const color = getRingColor(bat, Boolean(dev?.charging), this.settings.lowBatteryThreshold);
      return `
        <div class="pod-pill">
          <div class="pod-pill-top">
            <span class="pod-pill-tag">${tag}</span>
            <span>${dev?.charging ? `<span class="mini-bolt">${BOLT_ICON}</span>` : ""}${
              bat !== null ? `${bat}%` : "--"
            }</span>
          </div>
          <div class="pod-pill-bar">
            <div class="pod-pill-fill" style="width:${pct}%; --ring-color:${color};"></div>
          </div>
        </div>
      `;
    };

    return `
      <div class="list-row airpods-list-row ${offline} ${selected}" data-select-id="${escapeHtml(grp.id)}">
        <div class="list-icon">${getDeviceIcon("airpods_group")}</div>
        <div class="list-info">
          <div class="list-top">
            <span class="list-name">${escapeHtml(this.getDisplayName(grp))}</span>
            <span class="conn-pill">${conn.icon}${conn.text}</span>
          </div>
          <div class="airpods-pills">
            ${renderPill("L", grp.left)}
            ${renderPill("R", grp.right)}
            ${renderPill("盒", grp.case)}
          </div>
        </div>
      </div>
    `;
  }

  private renderRingCard(dev: BatteryDevice): string {
    const r = 23;
    const circumference = 2 * Math.PI * r;
    const pct = dev.battery === null ? 0 : Math.max(0, Math.min(100, dev.battery));
    const offset = circumference * (1 - pct / 100);
    const color = getRingColor(dev.battery, dev.charging, this.settings.lowBatteryThreshold);
    const conn = getConnLabel(dev.connection, dev.online);
    const low =
      dev.battery !== null && !dev.charging && dev.battery <= this.settings.lowBatteryThreshold;
    const cls = [
      "ring-card",
      dev.online ? "" : "offline",
      dev.charging ? "charging" : "",
      low ? "low" : "",
      this.selectedId === dev.id ? "selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

    return `
      <div class="${cls}" data-select-id="${escapeHtml(dev.id)}" title="点击查看电池健康与详情">
        <div class="ring-wrap">
          <svg class="ring-svg" viewBox="0 0 56 56">
            <circle class="ring-track" cx="28" cy="28" r="${r}" />
            <circle
              class="ring-progress"
              cx="28"
              cy="28"
              r="${r}"
              style="--ring-color: ${color}; stroke-dasharray: ${circumference.toFixed(2)}; stroke-dashoffset: ${offset.toFixed(2)};"
            />
          </svg>
          <div class="ring-center-icon">${getDeviceIcon(dev.kind)}</div>
          ${dev.charging ? `<div class="bolt-badge">${BOLT_ICON}</div>` : ""}
        </div>
        <div class="ring-percent">${dev.battery !== null ? `${dev.battery}%` : "--"}</div>
        <div class="ring-name">${escapeHtml(this.getDisplayName(dev))}</div>
        <div class="ring-meta">${conn.icon}<span>${conn.text}</span></div>
      </div>
    `;
  }

  private renderListRow(dev: BatteryDevice): string {
    const pct = dev.battery === null ? 0 : Math.max(0, Math.min(100, dev.battery));
    const color = getRingColor(dev.battery, dev.charging, this.settings.lowBatteryThreshold);
    const conn = getConnLabel(dev.connection, dev.online);
    const cls = [
      "list-row",
      dev.online ? "" : "offline",
      this.selectedId === dev.id ? "selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const etaInline =
      dev.online && dev.charging && dev.battery !== null && dev.battery < 100
        ? formatEta(dev.eta_full_min, true)
        : null;

    return `
      <div class="${cls}" data-select-id="${escapeHtml(dev.id)}" title="点击查看电池健康与详情">
        <div class="list-icon">${getDeviceIcon(dev.kind)}</div>
        <div class="list-info">
          <div class="list-top">
            <span class="list-name">${escapeHtml(this.getDisplayName(dev))}</span>
            <span class="conn-pill">${conn.icon}${conn.text}</span>
            ${etaInline ? `<span class="conn-pill" style="color:var(--green);">${etaInline}充满</span>` : ""}
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%; --ring-color:${color};"></div>
          </div>
        </div>
        <div class="list-right">
          ${dev.charging ? `<span class="inline-bolt">${BOLT_ICON}</span>` : ""}
          <span>${dev.battery !== null ? `${dev.battery}%` : "--"}</span>
        </div>
      </div>
    `;
  }

  private getHistoryForItem(item: DisplayItem): { label: string; points: HistoryPoint[] } {
    if (this.settings.demoMode) {
      const targetId = item.isGroup ? "demo-ipad" : item.id;
      return { label: "24 小时电量趋势（演示）", points: getDemoHistory(targetId) };
    }
    const histMap = this.payload?.history || {};
    if (item.isGroup) {
      const candidates: Array<{ dev?: BatteryDevice; name: string }> = [
        { dev: item.case, name: "充电盒 24h 趋势" },
        { dev: item.left, name: "左耳 24h 趋势" },
        { dev: item.right, name: "右耳 24h 趋势" },
      ];
      for (const c of candidates) {
        if (c.dev && histMap[c.dev.id]?.length) {
          return { label: c.name, points: histMap[c.dev.id] };
        }
      }
      const fallbackBat = item.case?.battery ?? item.left?.battery ?? item.right?.battery;
      return {
        label: "24 小时电量趋势",
        points:
          fallbackBat !== null && fallbackBat !== undefined
            ? [{ t: item.last_seen, b: fallbackBat, c: item.case?.charging ? 1 : 0 }]
            : [],
      };
    }

    const pts = histMap[item.id] || [];
    if (pts.length > 0) return { label: "24 小时电量趋势", points: pts };
    if (item.battery !== null) {
      return {
        label: "24 小时电量趋势",
        points: [{ t: item.last_seen, b: item.battery, c: item.charging ? 1 : 0 }],
      };
    }
    return { label: "24 小时电量趋势", points: [] };
  }

  private renderHistoryChart(item: DisplayItem): string {
    const { label, points } = this.getHistoryForItem(item);
    if (points.length === 0) return "";

    const w = 280;
    const h = 64;
    const padLeft = 4;
    const padRight = 26;
    const padTop = 7;
    const padBottom = 5;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    const minB = Math.min(...points.map((p) => p.b));
    const maxB = Math.max(...points.map((p) => p.b));
    const latest = points[points.length - 1];
    const lineColor = getRingColor(latest.b, latest.c === 1, this.settings.lowBatteryThreshold);

    const toY = (b: number) => padTop + plotH * (1 - Math.max(0, Math.min(100, b)) / 100);

    let coords: Array<{ x: number; y: number }> = [];
    if (points.length === 1) {
      const y = toY(points[0].b);
      coords = [
        { x: padLeft, y },
        { x: padLeft + plotW, y },
      ];
    } else {
      const tMin = points[0].t;
      const tMax = Math.max(points[points.length - 1].t, tMin + 1);
      coords = points.map((p) => ({
        x: padLeft + ((p.t - tMin) / (tMax - tMin)) * plotW,
        y: toY(p.b),
      }));
    }

    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(" ");
    const baseY = (padTop + plotH).toFixed(1);
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${baseY} L${coords[0].x.toFixed(1)},${baseY} Z`;
    const lastPt = coords[coords.length - 1];
    const gradId = `batGrad_${item.id.replace(/[^a-zA-Z0-9]/g, "")}`;

    const summary =
      points.length <= 1
        ? "刚开始记录 · 随时间自动绘制"
        : `最高 ${maxB}% · 最低 ${minB}%`;

    const startLabel = points.length <= 1 ? formatClock(points[0].t) : formatClock(points[0].t);

    return `
      <div class="chart-box">
        <div class="chart-head">
          <strong>${escapeHtml(label)}</strong>
          <span>${escapeHtml(summary)}</span>
        </div>
        <svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
          <defs>
            <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.34" />
              <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          <line class="chart-grid-line" x1="${padLeft}" y1="${toY(100).toFixed(1)}" x2="${padLeft + plotW}" y2="${toY(100).toFixed(1)}" />
          <line class="chart-grid-line" x1="${padLeft}" y1="${toY(50).toFixed(1)}" x2="${padLeft + plotW}" y2="${toY(50).toFixed(1)}" />
          <line class="chart-grid-line" x1="${padLeft}" y1="${toY(0).toFixed(1)}" x2="${padLeft + plotW}" y2="${toY(0).toFixed(1)}" />
          <text class="chart-grid-label" x="${padLeft + plotW + 4}" y="${(toY(100) + 3).toFixed(1)}">100</text>
          <text class="chart-grid-label" x="${padLeft + plotW + 4}" y="${(toY(50) + 3).toFixed(1)}">50</text>
          <text class="chart-grid-label" x="${padLeft + plotW + 4}" y="${(toY(0) + 2).toFixed(1)}">0</text>
          <path d="${areaPath}" fill="url(#${gradId})" />
          <path d="${linePath}" fill="none" stroke="${lineColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="3.4" fill="${lineColor}" stroke="#fff" stroke-width="1.3" />
        </svg>
        <div class="chart-foot">
          <span>${startLabel}</span>
          <span>${points.length > 1 ? `共 ${points.length} 个采样点` : "实时监控中"}</span>
          <span>现在 ${latest.b}%</span>
        </div>
      </div>
    `;
  }

  private renderSettingsDrawer(): string {
    if (!this.showSettings) return "";
    const animCls = this.detailJustOpened ? "animate-in" : "";
    const intervalChoices = [3, 5, 10, 30];
    const lowChoices = [10, 15, 20, 30];
    const fullChoices = [80, 90, 95, 100];

    return `
      <div class="detail-drawer ${animCls}">
        <div class="detail-head">
          <div>
            <div class="detail-title">偏好与提醒设置</div>
            <div class="detail-sub">刷新频率、低电量与护电池充满阈值</div>
          </div>
          <button class="icon-btn" id="btn-close-settings" title="关闭设置">${UI_ICONS.close}</button>
        </div>

        <div class="settings-group">
          <div class="settings-row">
            <span class="settings-label">设备刷新间隔</span>
            <span class="settings-hint">每 ${this.settings.pollIntervalSec} 秒查询一次</span>
          </div>
          <div class="seg-control">
            ${intervalChoices
              .map(
                (v) =>
                  `<button class="seg-btn ${this.settings.pollIntervalSec === v ? "active" : ""}" data-poll-interval="${v}">${v}秒</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="settings-row">
          <div>
            <div class="settings-label">开启系统通知提醒</div>
            <div class="settings-hint">每个充放电周期只提醒一次</div>
          </div>
          <button class="switch-btn ${this.settings.notificationsEnabled ? "on" : ""}" id="btn-toggle-notify-sw" aria-label="通知开关">
            <span class="switch-knob"></span>
          </button>
        </div>

        <div class="settings-group">
          <div class="settings-row">
            <span class="settings-label">低电量提醒</span>
            <span class="settings-hint">未充电且 ≤ ${this.settings.lowBatteryThreshold}%</span>
          </div>
          <div class="seg-control">
            ${lowChoices
              .map(
                (v) =>
                  `<button class="seg-btn ${this.settings.lowBatteryThreshold === v ? "active" : ""}" data-low-threshold="${v}">${v}%</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-row">
            <span class="settings-label">充满提醒（护电池）</span>
            <span class="settings-hint">充电中且 ≥ ${this.settings.fullBatteryThreshold}%</span>
          </div>
          <div class="seg-control">
            ${fullChoices
              .map(
                (v) =>
                  `<button class="seg-btn ${this.settings.fullBatteryThreshold === v ? "active" : ""}" data-full-threshold="${v}">${v}%</button>`
              )
              .join("")}
          </div>
          <div class="settings-hint">仅提醒 iPhone / iPad / Watch / 充电盒，不打扰盒内耳机</div>
        </div>

        ${
          (this.settings.hiddenIds?.length ?? 0) > 0
            ? `<div class="settings-row">
                <span class="settings-hint">已屏蔽 ${this.settings.hiddenIds.length} 个设备</span>
                <button class="alias-save-btn" id="btn-restore-hidden">全部恢复显示</button>
              </div>`
            : ""
        }

        <div class="detail-actions">
          <span>托盘右键可开开机自启 / 贴边隐藏</span>
          <button class="test-notify-btn" id="btn-test-notify">${UI_ICONS.bell}测试通知</button>
        </div>
      </div>
    `;
  }

  private renderDetailDrawer(items: DisplayItem[]): string {
    if (this.showSettings) return this.renderSettingsDrawer();
    if (!this.selectedId) return "";
    const item = items.find((i) => i.id === this.selectedId);
    if (!item) return "";

    const stats: Array<{ label: string; value: string; cls?: string }> = [];
    let subtitle = formatAge(item.last_seen);

    if (item.isGroup) {
      subtitle = `${item.model} · ${formatAge(item.last_seen)}`;
      stats.push({
        label: "左耳 / 右耳",
        value: `${item.left?.battery ?? "--"}% / ${item.right?.battery ?? "--"}%`,
      });
      const caseEta = item.case?.charging ? formatEta(item.case?.eta_full_min, true) : null;
      stats.push({
        label: "充电盒",
        value: `${item.case?.battery ?? "--"}%${
          item.case?.charging ? (caseEta ? ` · ${caseEta}充满` : " · 充电中") : ""
        }`,
        cls: item.case?.charging ? "good" : undefined,
      });
      if (item.rssi !== undefined && item.rssi !== null) {
        stats.push({ label: "蓝牙信号 (RSSI)", value: `${item.rssi} dBm` });
      }
      stats.push({ label: "监听策略", value: "每60秒刷新" });
    } else {
      const d = item.details;
      subtitle = `${item.model || item.kind.toUpperCase()} · ${formatAge(item.last_seen)}`;
      if (d?.health_percent !== undefined) {
        const capInfo =
          d.nominal_capacity && d.design_capacity
            ? ` (${d.nominal_capacity}/${d.design_capacity})`
            : "";
        stats.push({
          label: "电池健康度",
          value: `${d.health_percent}%${capInfo}`,
          cls: d.health_percent >= 80 ? "good" : "warn",
        });
      }
      if (d?.cycle_count !== undefined) {
        stats.push({ label: "循环次数", value: `${d.cycle_count} 次` });
      }
      if (item.charging && item.online) {
        const etaStr = formatEta(item.eta_full_min);
        stats.push({
          label: "预计充满",
          value: etaStr || (item.battery === 100 ? "已充满" : "正在估算..."),
          cls: "good",
        });
      }
      if (d?.power_watts !== undefined) {
        const sign = d.power_watts > 0 ? "+" : "";
        stats.push({
          label: "实时电池功率",
          value: `${sign}${d.power_watts.toFixed(2)} W`,
          cls: d.power_watts > 0 ? "good" : undefined,
        });
      }
      if (d?.adapter_watts !== undefined && item.charging) {
        const typeStr = d.is_wireless_charge ? "无线充" : d.adapter_desc || "有线充";
        stats.push({ label: "充电器规格", value: `${d.adapter_watts}W · ${typeStr}` });
      } else if (d?.voltage_v !== undefined) {
        stats.push({
          label: d.temp_c !== undefined ? "电压 / 温度" : "电池电压",
          value:
            d.temp_c !== undefined
              ? `${d.voltage_v}V · ${d.temp_c}°C`
              : `${d.voltage_v} V`,
        });
      }
      if (stats.length === 0) {
        stats.push({
          label: "充电状态",
          value: item.charging ? "充电中" : "未充电",
          cls: item.charging ? "good" : undefined,
        });
        stats.push({
          label: "连接方式",
          value: getConnLabel(item.connection, item.online).text,
        });
      }
      if (item.last_ip) {
        stats.push({ label: "局域网 IP", value: item.last_ip });
      }
    }

    const canRemove = !this.settings.demoMode && !item.online;
    const animCls = this.detailJustOpened ? "animate-in" : "";
    const currentAlias = this.settings.aliases?.[item.id] || "";

    return `
      <div class="detail-drawer ${animCls}">
        <div class="detail-head">
          <div>
            <div class="detail-title">${escapeHtml(this.getDisplayName(item))}</div>
            <div class="detail-sub">${escapeHtml(subtitle)}</div>
          </div>
          <button class="icon-btn" id="btn-close-detail" title="收起详情">${UI_ICONS.close}</button>
        </div>
        <div class="detail-grid">
          ${stats
            .slice(0, 6)
            .map(
              (s) => `
            <div class="stat-box">
              <span class="stat-label">${escapeHtml(s.label)}</span>
              <span class="stat-val ${s.cls || ""}">${escapeHtml(s.value)}</span>
            </div>
          `
            )
            .join("")}
        </div>
        ${this.renderHistoryChart(item)}
        ${
          !this.settings.demoMode
            ? `<div class="alias-row">
                <input class="alias-input" id="alias-input" type="text" maxlength="24" placeholder="自定义短昵称（留空恢复原名）" value="${escapeHtml(
                  currentAlias
                )}" data-alias-id="${escapeHtml(item.id)}" />
                <button class="alias-save-btn" id="btn-save-alias" data-alias-id="${escapeHtml(
                  item.id
                )}">改名</button>
              </div>`
            : ""
        }
        <div class="detail-actions">
          <span>悬停托盘可秒看电量</span>
          <div class="detail-btn-group">
            ${
              !this.settings.demoMode
                ? `<button class="muted-link" id="btn-hide-device" data-id="${escapeHtml(
                    item.id
                  )}">屏蔽此设备</button>`
                : ""
            }
            ${
              canRemove
                ? `<button class="danger-link" id="btn-remove-device" data-id="${escapeHtml(
                    item.id
                  )}">${UI_ICONS.trash}移除缓存</button>`
                : ""
            }
          </div>
        </div>
      </div>
    `;
  }

  private render(): void {
    const prevScrollTop = this.root.querySelector<HTMLElement>(".widget-body")?.scrollTop ?? 0;
    const rawDevices = this.getActiveDevices();
    const items = this.getDisplayItems();
    const status = this.payload?.status;
    this.syncTrayTooltip(items);

    const usbNeedsWifi = !this.settings.demoMode
      ? rawDevices.find(
          (d) =>
            (d.kind === "iphone" || d.kind === "ipad") &&
            d.connection === "usb" &&
            d.wifi_enabled === false
        )
      : undefined;

    const dotClass = this.settings.demoMode ? "demo" : status?.error ? "warn" : "";
    const onlineCount = items.filter((d) => d.online).length;
      const headerTitle = this.settings.demoMode
      ? "MicaBattery · 演示"
      : items.length > 0
      ? `MicaBattery · ${onlineCount}/${items.length}`
      : "MicaBattery";

    let bodyHtml = "";
    if (items.length === 0) {
      const btNote =
        status && !status.bluetooth_ok
          ? status.bluetooth_note || "当前电脑未检测到可用蓝牙（AirPods 需开启蓝牙）。"
          : "已自动开启 AirPods 蓝牙监听。";
      bodyHtml = `
        <div class="empty-box">
          <div class="empty-title">等待连接苹果设备</div>
          <div class="empty-desc">
            首次使用请用数据线连接 iPhone / iPad 并点「信任此电脑」，开启 Wi-Fi 同步后即可无线显示手机、平板及配对 Apple Watch 电量。<br/>
            ${escapeHtml(btNote)}
          </div>
          <div class="action-row">
            <button class="pill-btn primary" id="btn-demo-start">预览苹果小组件效果</button>
            <button class="pill-btn" id="btn-empty-refresh">重新扫描</button>
          </div>
        </div>
      `;
    } else if (this.settings.viewMode === "rings") {
      const slotCount = items.reduce((acc, it) => acc + (it.isGroup ? 2 : 1), 0);
      const gridCls =
        slotCount >= 5 ? "rings-grid cols-4" : slotCount === 3 ? "rings-grid cols-3" : "rings-grid";
      bodyHtml = `<div class="${gridCls}">${items
        .map((it) => (it.isGroup ? this.renderAirPodsGroupRing(it) : this.renderRingCard(it)))
        .join("")}</div>`;
    } else {
      bodyHtml = `<div class="list-stack">${items
        .map((it) => (it.isGroup ? this.renderAirPodsGroupList(it) : this.renderListRow(it)))
        .join("")}</div>`;
    }

    bodyHtml += this.renderDetailDrawer(items);

    const footerMsg = this.toastText
      ? this.toastText
      : this.settings.demoMode
      ? "点击设备可看健康度与功率 · 连接真机自动切换"
      : this.payload
      ? `${formatAge(this.payload.timestamp)}${
          status && !status.bluetooth_ok ? " · 蓝牙未开" : ""
        }`
      : "正在启动采集引擎...";

    const dragAttr = this.settings.locked ? "" : "data-tauri-drag-region";
    const cardCls = [
      "widget-card",
      this.isCollapsed ? "edge-collapsed" : "",
      this.dockedEdge === "right" ? "edge-right" : this.dockedEdge === "left" ? "edge-left" : "",
    ]
      .filter(Boolean)
      .join(" ");

    this.root.innerHTML = `
      <div class="stage">
        <div class="${cardCls}">
          <div class="edge-handle"></div>
          <div class="widget-header ${this.settings.locked ? "locked" : ""}" id="widget-header" ${dragAttr}>
            <div class="brand" ${dragAttr}>
              <span class="status-dot ${dotClass}"></span>
              <span class="brand-title" ${dragAttr}>${escapeHtml(headerTitle)}</span>
            </div>
            <div class="toolbar">
              <button class="icon-btn ${this.settings.demoMode ? "active" : ""}" id="btn-demo" title="切换演示预览">
                ${UI_ICONS.sparkle}
              </button>
              <button class="icon-btn" id="btn-view" title="切换圆环 / 列表视图">
                ${this.settings.viewMode === "rings" ? UI_ICONS.list : UI_ICONS.rings}
              </button>
              <button class="icon-btn" id="btn-theme" title="切换深浅毛玻璃主题">
                ${this.settings.theme === "dark" ? UI_ICONS.sun : UI_ICONS.moon}
              </button>
              <button class="icon-btn ${this.showSettings ? "active" : ""}" id="btn-settings" title="电量提醒阈值设置">
                ${UI_ICONS.settings}
              </button>
              <button class="icon-btn ${this.settings.locked ? "active" : ""}" id="btn-lock" title="${
                this.settings.locked ? "解锁位置" : "锁定位置"
              }">
                ${this.settings.locked ? UI_ICONS.lock : UI_ICONS.unlock}
              </button>
              <button class="icon-btn ${this.settings.alwaysOnTop ? "active" : ""}" id="btn-pin" title="窗口置顶">
                ${UI_ICONS.pin}
              </button>
              <button class="icon-btn ${this.refreshing ? "spinning" : ""}" id="btn-refresh" title="立即刷新">
                ${UI_ICONS.refresh}
              </button>
              <button class="icon-btn" id="btn-hide" title="最小化到托盘">
                ${UI_ICONS.hide}
              </button>
            </div>
          </div>

          <div class="widget-body">${bodyHtml}</div>

          <div class="widget-footer">
            <div class="footer-left" title="${escapeHtml(footerMsg)}">${escapeHtml(footerMsg)}</div>
            ${
              usbNeedsWifi
                ? `<button class="wifi-enable-btn" id="btn-enable-wifi" data-udid="${escapeHtml(
                    usbNeedsWifi.id
                  )}">开启 Wi-Fi 无线读取</button>`
                : `<input class="opacity-slider" id="opacity-slider" type="range" min="0.50" max="0.96" step="0.02" value="${this.settings.opacity}" title="调节毛玻璃透明度" />`
            }
          </div>
        </div>
      </div>
    `;

    this.detailJustOpened = false;
    const newBody = this.root.querySelector<HTMLElement>(".widget-body");
    if (newBody && prevScrollTop > 0) {
      newBody.scrollTop = prevScrollTop;
    }
    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelector("#btn-view")?.addEventListener("click", () => this.toggleViewMode());
    this.root.querySelector("#btn-theme")?.addEventListener("click", () => this.toggleTheme());
    this.root.querySelector("#btn-lock")?.addEventListener("click", () => this.toggleLock());
    this.root.querySelector("#btn-pin")?.addEventListener("click", () => void this.togglePin());
    this.root
      .querySelector("#btn-refresh")
      ?.addEventListener("click", () => void this.triggerRefresh());
    this.root
      .querySelector("#btn-empty-refresh")
      ?.addEventListener("click", () => void this.triggerRefresh());

    const toggleDemo = () => {
      this.settings.demoMode = !this.settings.demoMode;
      saveSettings(this.settings);
      this.selectedId = null;
      this.render();
      void this.syncWindowHeight();
    };
    this.root.querySelector("#btn-demo")?.addEventListener("click", toggleDemo);
    this.root.querySelector("#btn-demo-start")?.addEventListener("click", toggleDemo);

    this.root.querySelector("#btn-hide")?.addEventListener("click", async () => {
      if (this.isTauri) {
        try {
          await getCurrentWindow().hide();
        } catch {
          // ignore
        }
      }
    });

    this.root.querySelector("#btn-enable-wifi")?.addEventListener("click", (e) => {
      const udid = (e.currentTarget as HTMLElement).dataset.udid;
      if (udid) void this.enableWifiForUsbDevice(udid);
    });

    this.root.querySelector("#opacity-slider")?.addEventListener("input", (e) => {
      const val = parseFloat((e.currentTarget as HTMLInputElement).value);
      this.settings.opacity = val;
      this.applyTheme();
      saveSettings(this.settings);
    });

    // Click device card/row to toggle inline health, 24h trend & wattage detail drawer
    this.root.querySelectorAll<HTMLElement>("[data-select-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.selectId || null;
        const closing = this.selectedId === id && !this.showSettings;
        this.showSettings = false;
        this.selectedId = closing ? null : id;
        this.detailJustOpened = !closing;
        this.render();
        void this.syncWindowHeight();
      });
    });

    this.root.querySelector("#btn-settings")?.addEventListener("click", () => {
      const closing = this.showSettings;
      this.showSettings = !closing;
      if (this.showSettings) this.selectedId = null;
      this.detailJustOpened = !closing;
      this.render();
      void this.syncWindowHeight();
    });

    this.root.querySelector("#btn-close-settings")?.addEventListener("click", () => {
      this.showSettings = false;
      this.render();
      void this.syncWindowHeight();
    });

    this.root.querySelector("#btn-toggle-notify-sw")?.addEventListener("click", () => {
      this.settings.notificationsEnabled = !this.settings.notificationsEnabled;
      saveSettings(this.settings);
      this.syncTrayChecks();
      this.showToast(
        this.settings.notificationsEnabled ? "已开启电量系统通知" : "已关闭电量系统通知"
      );
    });

    this.root.querySelectorAll<HTMLElement>("[data-poll-interval]").forEach((el) => {
      el.addEventListener("click", () => {
        const val = Number(el.dataset.pollInterval);
        if (!Number.isNaN(val)) {
          this.settings.pollIntervalSec = val;
          saveSettings(this.settings);
          if (this.isTauri) {
            void invoke("set_poll_interval", { seconds: val });
          }
          this.showToast(`刷新间隔已切换为每 ${val} 秒`);
        }
      });
    });

    this.root.querySelectorAll<HTMLElement>("[data-low-threshold]").forEach((el) => {
      el.addEventListener("click", () => {
        const val = Number(el.dataset.lowThreshold);
        if (!Number.isNaN(val)) {
          this.settings.lowBatteryThreshold = val;
          this.notifiedLow.clear();
          saveSettings(this.settings);
          this.showToast(`低电量提醒阈值已设为 ${val}%`);
        }
      });
    });

    this.root.querySelectorAll<HTMLElement>("[data-full-threshold]").forEach((el) => {
      el.addEventListener("click", () => {
        const val = Number(el.dataset.fullThreshold);
        if (!Number.isNaN(val)) {
          this.settings.fullBatteryThreshold = val;
          this.notifiedFull.clear();
          saveSettings(this.settings);
          this.showToast(`充满提醒阈值已设为 ${val}%`);
        }
      });
    });

    this.root.querySelector("#btn-test-notify")?.addEventListener("click", () => {
      if (this.isTauri) {
        void invoke("send_notification", {
          title: "MicaBattery 通知测试",
          body: `低电量 ≤ ${this.settings.lowBatteryThreshold}% / 充满 ≥ ${this.settings.fullBatteryThreshold}% 时会这样提醒你。`,
        });
        this.showToast("已发送测试通知，请看右下角系统通知");
      }
    });

    this.root.querySelector("#btn-close-detail")?.addEventListener("click", () => {
      this.selectedId = null;
      this.render();
      void this.syncWindowHeight();
    });

    this.root.querySelector("#btn-remove-device")?.addEventListener("click", (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (id) void this.removeSelectedDevice(id);
    });

    const saveAliasAction = () => {
      const input = this.root.querySelector<HTMLInputElement>("#alias-input");
      const id = input?.dataset.aliasId;
      if (!input || !id) return;
      const val = input.value.trim();
      const nextAliases = { ...(this.settings.aliases || {}) };
      if (val) {
        nextAliases[id] = val;
      } else {
        delete nextAliases[id];
      }
      this.settings.aliases = nextAliases;
      saveSettings(this.settings);
      this.showToast(val ? `已改名为「${val}」` : "已恢复设备原名");
    };
    this.root.querySelector("#btn-save-alias")?.addEventListener("click", saveAliasAction);
    this.root.querySelector("#alias-input")?.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter") saveAliasAction();
    });

    this.root.querySelector("#btn-hide-device")?.addEventListener("click", (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (!id) return;
      const set = new Set(this.settings.hiddenIds || []);
      set.add(id);
      this.settings.hiddenIds = Array.from(set);
      saveSettings(this.settings);
      this.selectedId = null;
      this.showToast("已屏蔽该设备（可在设置面板一键恢复）");
      void this.syncWindowHeight();
    });

    this.root.querySelector("#btn-restore-hidden")?.addEventListener("click", () => {
      this.settings.hiddenIds = [];
      saveSettings(this.settings);
      this.showToast("已恢复全部屏蔽设备");
      void this.syncWindowHeight();
    });

    // Snap to screen edge after finishing a drag on the header
    this.root.querySelector("#widget-header")?.addEventListener("mouseup", async () => {
      if (!this.isTauri || this.settings.locked) return;
      try {
        const edge = await invoke<string>("snap_to_screen_edge");
        this.dockedEdge = edge === "left" || edge === "right" ? edge : "none";
      } catch {
        // ignore
      }
    });
  }
}

const appRoot = document.getElementById("app");
if (appRoot) {
  new BatteryWidgetApp(appRoot);
}
