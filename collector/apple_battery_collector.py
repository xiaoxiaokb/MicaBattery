#!/usr/bin/env python3
"""
Apple Battery Collector for Windows (Tauri Sidecar / Standalone Probe)
Collects real-time battery status for:
  - iPhone / iPad via usbmuxd (USB + Wi-Fi) using pymobiledevice3
  - Apple Watch via paired iPhone's com.apple.companion_proxy service
  - AirPods (Left / Right / Case / Max) via Windows BLE passive broadcast (bleak)

Emits newline-delimited JSON (NDJSON) snapshots to stdout.
Accepts stdin commands:
  - refresh
  - enable_wifi:<udid>
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import plistlib
import socket
import struct
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

# Ensure UTF-8 stdout on Windows
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
        sys.stderr.reconfigure(encoding="utf-8", line_buffering=True)
    except Exception:
        pass

APPLE_COMPANY_ID = 0x004C
BLE_ONLINE_TTL_SEC = 900  # 15 minutes so AirPods stay bright between periodic wake packets
BLE_SCANNER_REFRESH_SEC = 60  # Periodically cycle WinRT BLE watcher to avoid Windows throttling
WIFI_OFFLINE_GRACE_SEC = 60
BLE_MIN_RSSI = -85
POLL_INTERVAL_SEC = 5
HISTORY_RETENTION_SEC = 24 * 3600
HISTORY_MIN_INTERVAL_SEC = 300  # Record at least every 5 minutes, or immediately on >=2% / charging change

AIRPODS_MODELS: dict[int, tuple[str, bool]] = {
    # model_id: (friendly_name, is_over_ear_max)
    0x0220: ("AirPods", False),
    0x0F20: ("AirPods 2", False),
    0x1320: ("AirPods 3", False),
    0x1920: ("AirPods 4", False),
    0x1B20: ("AirPods 4 ANC", False),
    0x0E20: ("AirPods Pro", False),
    0x1420: ("AirPods Pro 2", False),
    0x2420: ("AirPods Pro 2", False),
    0x2720: ("AirPods Pro 3", False),
    0x0A20: ("AirPods Max", True),
    0x1F20: ("AirPods Max", True),
    0x0320: ("Powerbeats3", False),
    0x0520: ("BeatsX", False),
    0x0620: ("Beats Solo3", True),
    0x0920: ("Beats Studio3", True),
    0x0B20: ("Powerbeats Pro", False),
    0x0C20: ("Beats Solo Pro", True),
    0x1020: ("Beats Flex", False),
    0x1120: ("Beats Studio Buds", False),
    0x1220: ("Beats Fit Pro", False),
    0x1620: ("Beats Studio Buds+", False),
    0x1720: ("Beats Studio Pro", True),
}


def get_cache_path() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home())
    folder = Path(base) / "MicaBattery"
    folder.mkdir(parents=True, exist_ok=True)
    # Seamless migration from legacy AppleBatteryWidget folder
    legacy = Path(base) / "AppleBatteryWidget"
    if legacy.exists():
        for fname in ("cache.json", "history.json"):
            src = legacy / fname
            dst = folder / fname
            if src.exists() and not dst.exists():
                try:
                    dst.write_bytes(src.read_bytes())
                except Exception:
                    pass
    return folder / "cache.json"


def get_history_path() -> Path:
    return get_cache_path().parent / "history.json"


def emit_json(obj: dict[str, Any]) -> None:
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def emit_info(message: str) -> None:
    emit_json({"type": "info", "timestamp": int(time.time()), "message": message})


def unwrap_registry_val(val: Any, key: str) -> Any:
    if isinstance(val, dict):
        if key in val:
            return val[key]
        if len(val) == 1:
            return next(iter(val.values()))
    return val


def _signed_int64(val: Any) -> Optional[int]:
    if val is None:
        return None
    try:
        n = int(val)
        if n >= (1 << 63):
            n -= 1 << 64
        return n
    except Exception:
        return None


def parse_smart_battery(ioreg: Any) -> Optional[dict[str, Any]]:
    """Extract battery health, cycle count, real-time wattage, voltage, temp, and adapter info."""
    if not isinstance(ioreg, dict):
        return None

    # DiagnosticsService.ioregistry may wrap the entry inside {"IORegistry": {...}}
    root = ioreg.get("IORegistry") if isinstance(ioreg.get("IORegistry"), dict) else ioreg
    bat_data = root.get("BatteryData") if isinstance(root.get("BatteryData"), dict) else {}
    adapter = root.get("AdapterDetails") if isinstance(root.get("AdapterDetails"), dict) else {}

    cycle_count = root.get("CycleCount") or bat_data.get("CycleCount")
    design_cap = root.get("DesignCapacity") or bat_data.get("DesignCapacity")
    nominal_cap = (
        root.get("NominalChargeCapacity")
        or bat_data.get("NominalChargeCapacity")
        or root.get("AppleRawMaxCapacity")
        or bat_data.get("AppleRawMaxCapacity")
    )

    health_percent = None
    if design_cap and nominal_cap and int(design_cap) > 0:
        health_percent = round(min(100.0, (int(nominal_cap) / int(design_cap)) * 100.0), 1)

    voltage_mv = root.get("Voltage") or bat_data.get("Voltage")
    instant_ma = _signed_int64(root.get("InstantAmperage"))
    if instant_ma is None:
        instant_ma = _signed_int64(root.get("Amperage"))

    power_watts = None
    if voltage_mv is not None and instant_ma is not None:
        power_watts = round((int(voltage_mv) * instant_ma) / 1_000_000.0, 2)

    temp_raw = root.get("Temperature") or bat_data.get("Temperature")
    temp_c = None
    if temp_raw is not None:
        try:
            t = float(temp_raw)
            temp_c = round(t / 100.0 if t > 100 else t, 1)
        except Exception:
            pass

    adapter_watts = adapter.get("Watts")
    adapter_desc = adapter.get("Description")
    is_wireless = adapter.get("IsWireless")

    # Estimate minutes until full charge using AppleSmartBattery telemetry + CC/CV curve
    eta_full_min: Optional[int] = None
    is_charging_hw = bool(root.get("IsCharging"))
    cur_pct = root.get("CurrentCapacity") or bat_data.get("CurrentCapacity")
    cur_mah = (
        root.get("AppleRawCurrentCapacity")
        or bat_data.get("AppleRawCurrentCapacity")
        or bat_data.get("RemainingCapacity")
    )
    max_mah = (
        root.get("AppleRawMaxCapacity")
        or bat_data.get("AppleRawMaxCapacity")
        or nominal_cap
    )
    avg_ttf = root.get("AvgTimeToFull") or bat_data.get("AvgTimeToFull")
    if is_charging_hw:
        if cur_pct is not None and int(cur_pct) >= 100:
            eta_full_min = 0
        elif isinstance(avg_ttf, (int, float)) and 0 < avg_ttf < 600 and int(avg_ttf) != 65535:
            eta_full_min = int(round(avg_ttf))
        elif cur_mah is not None and max_mah is not None and instant_ma is not None and instant_ma >= 40:
            rem_mah = max(0, int(max_mah) - int(cur_mah))
            if rem_mah == 0:
                eta_full_min = 0
            elif cur_pct is not None and int(cur_pct) < 80:
                fast_mah = max(0, int(int(max_mah) * 0.80) - int(cur_mah))
                fast_min = (fast_mah / float(instant_ma)) * 60.0
                # Compensate for Apple CV trickle phase (80% -> 100% typically ~28 min)
                eta_full_min = max(1, min(300, int(round(fast_min + 28.0))))
            else:
                avg_ma = max(120.0, float(instant_ma) * 0.72)
                eta_full_min = max(1, min(240, int(round((rem_mah / avg_ma) * 60.0))))

    details: dict[str, Any] = {}
    if cycle_count is not None:
        details["cycle_count"] = int(cycle_count)
    if health_percent is not None:
        details["health_percent"] = health_percent
    if design_cap is not None:
        details["design_capacity"] = int(design_cap)
    if nominal_cap is not None:
        details["nominal_capacity"] = int(nominal_cap)
    if power_watts is not None:
        details["power_watts"] = power_watts
    if voltage_mv is not None:
        details["voltage_v"] = round(int(voltage_mv) / 1000.0, 2)
    if temp_c is not None:
        details["temp_c"] = temp_c
    if adapter_watts is not None:
        details["adapter_watts"] = int(adapter_watts)
    if adapter_desc:
        details["adapter_desc"] = str(adapter_desc)
    if is_wireless is not None:
        details["is_wireless_charge"] = bool(is_wireless)
    if eta_full_min is not None:
        details["eta_full_min"] = eta_full_min

    return details or None


def friendly_model(product_type: Optional[str]) -> Optional[str]:
    if not product_type:
        return None
    mapping = {
        "iPhone15,2": "iPhone 14 Pro",
        "iPhone15,3": "iPhone 14 Pro Max",
        "iPhone15,4": "iPhone 15",
        "iPhone15,5": "iPhone 15 Plus",
        "iPhone16,1": "iPhone 15 Pro",
        "iPhone16,2": "iPhone 15 Pro Max",
        "iPhone17,1": "iPhone 16 Pro",
        "iPhone17,2": "iPhone 16 Pro Max",
        "iPhone17,3": "iPhone 16",
        "iPhone17,4": "iPhone 16 Plus",
        "Watch7,5": "Apple Watch Ultra 2",
        "Watch7,4": "Apple Watch Series 9",
        "Watch7,3": "Apple Watch Series 9",
        "Watch7,2": "Apple Watch Series 9",
        "Watch7,1": "Apple Watch Series 9",
        "Watch7,8": "Apple Watch Series 10",
        "Watch7,9": "Apple Watch Series 10",
        "Watch7,10": "Apple Watch Series 10",
        "Watch7,11": "Apple Watch Series 10",
        "Watch6,18": "Apple Watch Ultra",
    }
    return mapping.get(product_type, product_type)


def load_all_pairing_records() -> dict[str, dict[str, Any]]:
    """Load pairing plists from Windows Apple Lockdown folder and ~/.pymobiledevice3."""
    records: dict[str, dict[str, Any]] = {}
    dirs = [
        Path(os.environ.get("PROGRAMDATA", r"C:\ProgramData")) / "Apple" / "Lockdown",
        Path.home() / ".pymobiledevice3",
    ]
    for folder in dirs:
        if not folder.exists():
            continue
        for p in folder.glob("*.plist"):
            if p.name.lower() == "systemconfiguration.plist":
                continue
            try:
                data = plistlib.loads(p.read_bytes())
                if isinstance(data, dict) and "HostCertificate" in data and "DeviceCertificate" in data:
                    udid = p.stem
                    # Prefer fresher record if duplicate UDID exists
                    if udid not in records:
                        records[udid] = data
            except Exception:
                pass
    return records


def discover_mobdev2_ips_sync(timeout_sec: float = 1.6) -> list[str]:
    """
    Send raw mDNS PTR queries for _apple-mobdev2._tcp.local. across all local IPv4 LAN interfaces.
    Works on Windows even when Apple Bonjour Service is not installed or a VPN adapter is active.
    """
    mcast_grp = "224.0.0.251"
    mcast_port = 5353
    header = struct.pack("!HHHHHH", 0, 0, 1, 0, 0, 0)
    qname = (
        b"".join(bytes([len(p)]) + p.encode("ascii") for p in "_apple-mobdev2._tcp.local".split("."))
        + b"\x00"
    )
    query = header + qname + struct.pack("!HH", 12, 1)

    bind_ips: list[str] = [""]
    try:
        import ifaddr

        for adapter in ifaddr.get_adapters():
            for ip in adapter.ips:
                if isinstance(ip.ip, str) and not ip.ip.startswith(("127.", "169.254.", "198.18.")):
                    bind_ips.append(ip.ip)
    except Exception:
        pass

    found: set[str] = set()
    sockets: list[socket.socket] = []
    for bip in dict.fromkeys(bind_ips):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.setblocking(False)
            s.bind((bip, 0))
            if bip:
                try:
                    s.setsockopt(
                        socket.IPPROTO_IP,
                        socket.IP_MULTICAST_IF,
                        socket.inet_aton(bip),
                    )
                except Exception:
                    pass
            s.sendto(query, (mcast_grp, mcast_port))
            sockets.append(s)
        except Exception:
            pass

    if not sockets:
        return []

    import select

    deadline = time.monotonic() + timeout_sec
    try:
        while time.monotonic() < deadline:
            rem = max(0.05, deadline - time.monotonic())
            readable, _, _ = select.select(sockets, [], [], rem)
            if not readable:
                break
            for s in readable:
                try:
                    data, addr = s.recvfrom(4096)
                    if b"_apple-mobdev2" in data and addr and addr[0]:
                        found.add(addr[0])
                except Exception:
                    pass
    finally:
        for s in sockets:
            try:
                s.close()
            except Exception:
                pass

    return sorted(found)


def parse_airpods_proximity(data: bytes, rssi: Optional[int]) -> Optional[dict[str, Any]]:
    """
    Parse Apple Continuity Proximity Pairing BLE payload (Company ID 0x004C).
    Header: data[0] == 0x07 (Proximity Pairing), data[1] == 0x19 (25 bytes).
    """
    if len(data) < 27:
        return None
    if data[0] != 0x07 or data[1] != 0x19:
        return None
    if rssi is not None and rssi < BLE_MIN_RSSI:
        return None

    model_id = (data[3] << 8) | data[4]
    model_info = AIRPODS_MODELS.get(model_id)
    if model_info is None:
        return None

    model_name, is_max = model_info
    status_byte = data[5]
    pods_byte = data[6]
    flags_case_byte = data[7]

    # Bit 5 (0x20) indicates whether Left is the primary broadcasting earbud
    left_is_primary = bool(status_byte & 0x20)

    primary_raw = pods_byte & 0x0F
    secondary_raw = (pods_byte >> 4) & 0x0F
    case_raw = flags_case_byte & 0x0F

    charge_flags = (flags_case_byte >> 4) & 0x0F
    primary_charging = bool(charge_flags & 0x01)
    secondary_charging = bool(charge_flags & 0x02)
    case_charging = bool(charge_flags & 0x04)

    def decode_nibble(n: int) -> Optional[int]:
        if 0 <= n <= 10:
            return n * 10
        return None

    if left_is_primary:
        left_pct = decode_nibble(primary_raw)
        right_pct = decode_nibble(secondary_raw)
        left_chg = primary_charging
        right_chg = secondary_charging
    else:
        right_pct = decode_nibble(primary_raw)
        left_pct = decode_nibble(secondary_raw)
        right_chg = primary_charging
        left_chg = secondary_charging

    case_pct = decode_nibble(case_raw)

    # Reject completely empty packets
    if left_pct is None and right_pct is None and case_pct is None:
        return None

    return {
        "model_id": f"{model_id:04x}",
        "model_name": model_name,
        "is_max": is_max,
        "left": left_pct,
        "right": right_pct,
        "case": case_pct,
        "left_charging": left_chg,
        "right_charging": right_chg,
        "case_charging": case_charging,
        "rssi": rssi,
    }


class AppleBatteryCollector:
    def __init__(self) -> None:
        self.cache_path = get_cache_path()
        self.history_path = get_history_path()
        self.devices: dict[str, dict[str, Any]] = {}
        self.history: dict[str, list[dict[str, Any]]] = {}
        self.status: dict[str, Any] = {
            "usbmux_ok": True,
            "bluetooth_ok": False,
            "bluetooth_note": "",
            "usb_count": 0,
            "wifi_count": 0,
            "error": None,
        }
        self._refresh_event = asyncio.Event()
        self._manual_refresh = False
        self._stop_event = asyncio.Event()
        self._poll_interval = POLL_INTERVAL_SEC
        self._wifi_requests: asyncio.Queue[str] = asyncio.Queue()
        self._remove_requests: asyncio.Queue[str] = asyncio.Queue()
        self._last_ble_emit = 0.0
        self._last_ble_scanner_start = 0.0
        self._ip_to_udid: dict[str, str] = {}
        self._load_cache()
        self._load_history()

    def _load_cache(self) -> None:
        try:
            if self.cache_path.exists():
                now = int(time.time())
                raw = json.loads(self.cache_path.read_text(encoding="utf-8"))
                if isinstance(raw, list):
                    for item in raw:
                        if isinstance(item, dict) and item.get("id"):
                            # Keep recent BLE readings bright across restarts within TTL
                            if item.get("connection") == "ble":
                                age = now - int(item.get("last_seen", 0))
                                item["online"] = age <= BLE_ONLINE_TTL_SEC
                            else:
                                item["online"] = False
                            self.devices[item["id"]] = item
                            if item.get("last_ip"):
                                self._ip_to_udid[str(item["last_ip"])] = str(item["id"])
        except Exception:
            pass

    def _save_cache(self) -> None:
        try:
            ordered = self._sorted_devices()
            self.cache_path.write_text(
                json.dumps(ordered, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _load_history(self) -> None:
        try:
            if self.history_path.exists():
                raw = json.loads(self.history_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    cutoff = int(time.time()) - HISTORY_RETENTION_SEC
                    for dev_id, pts in raw.items():
                        if isinstance(pts, list):
                            cleaned = [
                                p for p in pts
                                if isinstance(p, dict)
                                and int(p.get("t", 0)) >= cutoff
                                and p.get("b") is not None
                            ]
                            if cleaned:
                                self.history[str(dev_id)] = cleaned[-300:]
        except Exception:
            pass

    def _record_history_points(self) -> None:
        now = int(time.time())
        cutoff = now - HISTORY_RETENTION_SEC
        changed = False

        for dev_id, dev in self.devices.items():
            bat = dev.get("battery")
            if bat is None or not dev.get("online"):
                continue
            chg = 1 if dev.get("charging") else 0
            pts = self.history.setdefault(dev_id, [])

            # Prune expired points
            if pts and pts[0].get("t", 0) < cutoff:
                pts[:] = [p for p in pts if int(p.get("t", 0)) >= cutoff]
                changed = True

            should_add = False
            if not pts:
                should_add = True
            else:
                last = pts[-1]
                dt = now - int(last.get("t", 0))
                db = abs(int(bat) - int(last.get("b", 0)))
                dc = chg != int(last.get("c", 0))
                min_delta = 1 if chg == 1 else 2
                if dt >= HISTORY_MIN_INTERVAL_SEC or db >= min_delta or (dc and dt >= 15):
                    should_add = True

            if should_add:
                pts.append({"t": now, "b": int(bat), "c": chg})
                if len(pts) > 300:
                    del pts[:-300]
                changed = True

        if changed:
            try:
                self.history_path.write_text(
                    json.dumps(self.history, ensure_ascii=False),
                    encoding="utf-8",
                )
            except Exception:
                pass

    def _sorted_devices(self) -> list[dict[str, Any]]:
        order = {
            "iphone": 0,
            "watch": 1,
            "ipad": 2,
            "airpods_max": 3,
            "airpods_left": 4,
            "airpods_right": 5,
            "airpods_case": 6,
        }
        now = int(time.time())
        result = []
        for dev in self.devices.values():
            # Expire stale BLE online flag
            if dev.get("connection") == "ble" and now - int(dev.get("last_seen", 0)) > BLE_ONLINE_TTL_SEC:
                dev["online"] = False
            result.append(dev)
        result.sort(key=lambda d: (order.get(d.get("kind", ""), 99), d.get("name", "")))
        return result

    def _estimate_eta_from_history(self, dev_id: str, dev: dict[str, Any], cur_bat: int) -> Optional[int]:
        if cur_bat >= 100:
            return 0
        pts = self.history.get(dev_id) or []
        now = int(time.time())
        # Look back over the latest continuous charging window (up to 45 min)
        window: list[dict[str, Any]] = []
        for p in reversed(pts):
            if int(p.get("c", 0)) != 1 or now - int(p.get("t", 0)) > 2700:
                break
            window.append(p)

        # 1) Real measured charging slope when >= 1% gain over >= 45s is observed
        if len(window) >= 2:
            earliest = window[-1]
            latest = window[0]
            dt_min = (int(latest["t"]) - int(earliest["t"])) / 60.0
            db = int(latest["b"]) - int(earliest["b"])
            if dt_min >= 0.75 and db >= 1:
                rate = db / dt_min
                if 0.08 <= rate <= 6.0:
                    if cur_bat < 80:
                        # Account for CC/CV taper above 80%
                        fast_part = (80 - cur_bat) / rate
                        taper_part = 20 / max(0.35, rate * 0.55)
                        return max(1, min(240, int(round(fast_part + taper_part))))
                    return max(1, min(240, int(round((100 - cur_bat) / rate))))

        # 2) Model-calibrated initial fallback before first % jump arrives
        kind = dev.get("kind")
        model = str(dev.get("model") or "")
        if kind == "watch":
            # Series 10 fast-charges 0->80% in ~30 min; earlier Watches ~45 min; 80->100% ~18 min
            fast_rate = 2.4 if "Series 10" in model else 1.7
            taper_rate = 1.0
            if cur_bat < 80:
                return max(1, int(round((80 - cur_bat) / fast_rate + 20 / taper_rate)))
            return max(1, int(round((100 - cur_bat) / taper_rate)))
        if kind == "airpods_case":
            return max(1, int(round((100 - cur_bat) / 1.4)))

        return None

    def _attach_charging_etas(self) -> None:
        for dev_id, dev in self.devices.items():
            bat = dev.get("battery")
            if not dev.get("online") or not dev.get("charging") or bat is None:
                dev["eta_full_min"] = None
                continue
            if int(bat) >= 100:
                dev["eta_full_min"] = 0
                continue
            hw_eta = (dev.get("details") or {}).get("eta_full_min")
            if hw_eta is not None:
                dev["eta_full_min"] = int(hw_eta)
            else:
                dev["eta_full_min"] = self._estimate_eta_from_history(dev_id, dev, int(bat))

    def build_snapshot(self) -> dict[str, Any]:
        self._record_history_points()
        self._attach_charging_etas()
        return {
            "type": "snapshot",
            "timestamp": int(time.time()),
            "devices": self._sorted_devices(),
            "history": self.history,
            "status": dict(self.status),
        }

    async def poll_ios_devices(self) -> None:
        from pymobiledevice3 import usbmux
        from pymobiledevice3.lockdown import create_using_usbmux
        from pymobiledevice3.services.companion import CompanionProxyService

        now = int(time.time())
        seen_ids: set[str] = set()
        usb_count = 0
        wifi_count = 0

        try:
            mux_devices = await asyncio.wait_for(usbmux.list_devices(), timeout=5.0)
            self.status["usbmux_ok"] = True
            self.status["error"] = None
        except Exception as exc:
            self.status["usbmux_ok"] = False
            self.status["error"] = f"usbmuxd 连接失败: {exc}"
            mux_devices = []

        # Deduplicate by serial; prefer USB over Network when both exist
        by_serial: dict[str, Any] = {}
        for mdev in mux_devices:
            serial = getattr(mdev, "serial", None)
            if not serial:
                continue
            if mdev.is_usb:
                usb_count += 1
                by_serial[serial] = mdev
            elif mdev.is_network:
                wifi_count += 1
                if serial not in by_serial:
                    by_serial[serial] = mdev

        self.status["usb_count"] = usb_count
        self.status["wifi_count"] = wifi_count

        for serial, mdev in by_serial.items():
            conn_type = "USB" if mdev.is_usb else "Network"
            conn_label = "usb" if mdev.is_usb else "wifi"
            lockdown = None
            try:
                # Over USB, allow generous time (45s) for the user to tap "Trust" and enter passcode
                op_timeout = 50.0 if mdev.is_usb else 8.0
                lockdown = await asyncio.wait_for(
                    create_using_usbmux(
                        serial=serial,
                        connection_type=conn_type,
                        autopair=mdev.is_usb,
                        pair_timeout=45.0 if mdev.is_usb else 5.0,
                    ),
                    timeout=op_timeout,
                )

                dev_name = await asyncio.wait_for(lockdown.get_value(key="DeviceName"), timeout=5.0) or "Apple Device"
                dev_class = (await asyncio.wait_for(lockdown.get_value(key="DeviceClass"), timeout=5.0) or "").lower()
                product_type = await asyncio.wait_for(lockdown.get_value(key="ProductType"), timeout=5.0) or ""
                battery_info = await asyncio.wait_for(lockdown.get_value(domain="com.apple.mobile.battery"), timeout=5.0) or {}

                wifi_enabled: Optional[bool] = None
                try:
                    wifi_enabled = bool(await asyncio.wait_for(lockdown.get_enable_wifi_connections(), timeout=4.0))
                except Exception:
                    wifi_enabled = None

                kind = "ipad" if "ipad" in dev_class else "iphone"
                cap = battery_info.get("BatteryCurrentCapacity")
                charging = bool(battery_info.get("BatteryIsCharging"))
                if battery_info.get("FullyCharged") and battery_info.get("ExternalConnected"):
                    charging = True

                details = await self._poll_smart_battery(lockdown)
                prev_details = self.devices.get(serial, {}).get("details")

                self.devices[serial] = {
                    "id": serial,
                    "name": str(dev_name),
                    "model": friendly_model(str(product_type)),
                    "kind": kind,
                    "battery": int(cap) if cap is not None else None,
                    "charging": charging,
                    "connection": conn_label,
                    "online": True,
                    "wifi_enabled": wifi_enabled,
                    "last_seen": now,
                    "parent_id": None,
                    "details": details or prev_details,
                }
                seen_ids.add(serial)

                # Query paired Apple Watch(es) through iPhone's com.apple.companion_proxy
                if kind == "iphone":
                    await self._poll_companion_watches(lockdown, serial, now, seen_ids)

            except Exception as exc:
                err_name = type(exc).__name__
                if "UserDeniedPairing" in err_name:
                    msg = "手机未信任此电脑：请解锁 iPhone、重新拔插数据线并点「信任」输入密码"
                    self.status["error"] = msg
                    emit_info(msg)
                elif "PasswordProtected" in err_name:
                    msg = "请先解锁 iPhone 屏幕以完成配对"
                    self.status["error"] = msg
                    emit_info(msg)
                elif "PairingDialogResponsePending" in err_name:
                    msg = "请在 iPhone 上点击「信任此电脑」并输入密码..."
                    self.status["error"] = msg
                    emit_info(msg)
                else:
                    sys.stderr.write(f"[WARN] 读取设备 {serial[:8]}({conn_type}) 失败: {exc}\n")
            finally:
                if lockdown is not None:
                    try:
                        await asyncio.wait_for(lockdown.close(), timeout=2.0)
                    except Exception:
                        pass

        # Fallback / Bonjour-free direct Wi-Fi discovery via raw mDNS + TCP lockdown (port 62078)
        wifi_direct_count = await self._poll_wifi_direct_devices(now, seen_ids)
        self.status["wifi_count"] = wifi_count + wifi_direct_count

        # Mark previously seen iOS/Watch devices not found this round as offline
        # (with a 60s grace period for Wi-Fi / Watch so brief DTIM sleep doesn't flicker)
        for dev_id, dev in self.devices.items():
            conn = dev.get("connection")
            if conn in ("usb", "wifi", "watch_via_iphone"):
                if dev_id not in seen_ids:
                    age = now - int(dev.get("last_seen", 0))
                    if conn == "usb" or age > WIFI_OFFLINE_GRACE_SEC:
                        dev["online"] = False

    async def _poll_wifi_direct_devices(self, now: int, seen_ids: set[str]) -> int:
        """
        Discover Wi-Fi iOS devices via direct UDP mDNS (_apple-mobdev2._tcp.local.) and
        connect over TCP port 62078 using local pairing records (no Bonjour required).
        """
        from pymobiledevice3.lockdown import create_using_tcp

        pair_records = load_all_pairing_records()
        if not pair_records:
            return 0

        try:
            ips = await asyncio.to_thread(discover_mobdev2_ips_sync, 1.5)
        except Exception:
            ips = []

        # Also include last-known IPs of cached devices that aren't currently online via USB
        candidate_ips: list[str] = list(ips)
        for ip, udid in list(self._ip_to_udid.items()):
            if udid not in seen_ids and ip not in candidate_ips:
                candidate_ips.append(ip)
        for dev in self.devices.values():
            last_ip = dev.get("last_ip")
            if last_ip and dev.get("id") not in seen_ids and last_ip not in candidate_ips:
                candidate_ips.append(last_ip)

        connected_count = 0
        for ip in candidate_ips:
            # Try matched UDID first, then remaining pairing records
            ordered_udids: list[str] = []
            if ip in self._ip_to_udid and self._ip_to_udid[ip] in pair_records:
                ordered_udids.append(self._ip_to_udid[ip])
            for u in pair_records:
                if u not in ordered_udids:
                    ordered_udids.append(u)

            for udid in ordered_udids:
                if udid in seen_ids:
                    continue
                lockdown = None
                try:
                    lockdown = await asyncio.wait_for(
                        create_using_tcp(
                            hostname=ip,
                            identifier=udid,
                            pair_record=pair_records[udid],
                            autopair=False,
                        ),
                        timeout=8.5,
                    )

                    dev_name = await asyncio.wait_for(lockdown.get_value(key="DeviceName"), timeout=5.0) or "Apple Device"
                    dev_class = (await asyncio.wait_for(lockdown.get_value(key="DeviceClass"), timeout=5.0) or "").lower()
                    product_type = await asyncio.wait_for(lockdown.get_value(key="ProductType"), timeout=5.0) or ""
                    battery_info = await asyncio.wait_for(lockdown.get_value(domain="com.apple.mobile.battery"), timeout=5.0) or {}

                    kind = "ipad" if "ipad" in dev_class else "iphone"
                    cap = battery_info.get("BatteryCurrentCapacity")
                    charging = bool(battery_info.get("BatteryIsCharging"))
                    if battery_info.get("FullyCharged") and battery_info.get("ExternalConnected"):
                        charging = True

                    details = await self._poll_smart_battery(lockdown)
                    prev_details = self.devices.get(udid, {}).get("details")

                    self._ip_to_udid[ip] = udid
                    self.devices[udid] = {
                        "id": udid,
                        "name": str(dev_name),
                        "model": friendly_model(str(product_type)),
                        "kind": kind,
                        "battery": int(cap) if cap is not None else None,
                        "charging": charging,
                        "connection": "wifi",
                        "online": True,
                        "wifi_enabled": True,
                        "last_seen": now,
                        "last_ip": ip,
                        "parent_id": None,
                        "details": details or prev_details,
                    }
                    seen_ids.add(udid)
                    connected_count += 1

                    if kind == "iphone":
                        await self._poll_companion_watches(lockdown, udid, now, seen_ids)
                    break
                except Exception:
                    pass
                finally:
                    if lockdown is not None:
                        try:
                            await lockdown.close()
                        except Exception:
                            pass

        return connected_count

    async def _poll_smart_battery(self, lockdown: Any) -> Optional[dict[str, Any]]:
        from pymobiledevice3.services.diagnostics import DiagnosticsService

        try:
            async with DiagnosticsService(lockdown) as diag:
                raw = await asyncio.wait_for(
                    diag.ioregistry(name="AppleSmartBattery"), timeout=4.0
                )
            return parse_smart_battery(raw)
        except Exception:
            return None

    async def _poll_companion_watches(
        self,
        lockdown: Any,
        iphone_serial: str,
        now: int,
        seen_ids: set[str],
    ) -> None:
        from pymobiledevice3.services.companion import CompanionProxyService

        try:
            companion = CompanionProxyService(lockdown)
            paired = await asyncio.wait_for(companion.list(), timeout=6.0)
            if not paired:
                return

            for entry in paired:
                watch_udid = entry.get("UDID") if isinstance(entry, dict) else str(entry)
                if not watch_udid:
                    continue

                watch_id = f"watch:{watch_udid}"
                cap = None
                charging = False
                product_type = None
                watch_name = "Apple Watch"

                for key in ("BatteryCurrentCapacity", "BatteryIsCharging", "ProductType", "DeviceName"):
                    try:
                        raw_val = await asyncio.wait_for(
                            companion.get_value(watch_udid, key), timeout=4.0
                        )
                        val = unwrap_registry_val(raw_val, key)
                        if key == "BatteryCurrentCapacity" and val is not None:
                            cap = int(val)
                        elif key == "BatteryIsCharging" and val is not None:
                            charging = bool(val)
                        elif key == "ProductType" and val:
                            product_type = str(val)
                        elif key == "DeviceName" and val:
                            watch_name = str(val)
                    except Exception:
                        pass

                # Only display Watch if we got at least battery or valid watch identity
                if cap is not None or product_type:
                    prev_bat = self.devices.get(watch_id, {}).get("battery")
                    self.devices[watch_id] = {
                        "id": watch_id,
                        "name": watch_name,
                        "model": friendly_model(product_type),
                        "kind": "watch",
                        "battery": cap if cap is not None else prev_bat,
                        "charging": charging,
                        "connection": "watch_via_iphone",
                        "online": cap is not None,
                        "last_seen": now,
                        "parent_id": iphone_serial,
                    }
                    seen_ids.add(watch_id)
        except Exception as exc:
            sys.stderr.write(f"[INFO] companion_proxy 跳过 ({iphone_serial[:8]}): {exc}\n")

    async def handle_enable_wifi(self, udid: str) -> None:
        from pymobiledevice3.lockdown import create_using_usbmux

        lockdown = None
        try:
            lockdown = await asyncio.wait_for(
                create_using_usbmux(serial=udid, connection_type="USB", autopair=True),
                timeout=8.0,
            )
            await lockdown.set_enable_wifi_connections(True)
            emit_info("已开启 Wi-Fi 无线读取！拔掉数据线也能在同局域网显示电量")
            self._refresh_event.set()
        except Exception as exc:
            emit_info(f"开启 Wi-Fi 失败（请确认手机已解锁并信任电脑）: {exc}")
        finally:
            if lockdown is not None:
                try:
                    await lockdown.close()
                except Exception:
                    pass

    def _on_ble_advertisement(self, device: Any, adv_data: Any) -> None:
        mfg = getattr(adv_data, "manufacturer_data", None) or {}
        payload = mfg.get(APPLE_COMPANY_ID)
        if not payload:
            return

        rssi = getattr(adv_data, "rssi", None)
        parsed = parse_airpods_proximity(bytes(payload), rssi)
        if not parsed:
            return

        now = int(time.time())
        base_id = f"ble:{parsed['model_id']}"
        model_name = parsed["model_name"]

        if parsed["is_max"]:
            bat = parsed["left"] if parsed["left"] is not None else parsed["right"]
            chg = bool(parsed["left_charging"] or parsed["right_charging"])
            if bat is not None:
                self.devices[f"{base_id}:max"] = {
                    "id": f"{base_id}:max",
                    "name": model_name,
                    "model": model_name,
                    "kind": "airpods_max",
                    "battery": bat,
                    "charging": chg,
                    "connection": "ble",
                    "online": True,
                    "last_seen": now,
                    "rssi": rssi,
                }
        else:
            if parsed["left"] is not None:
                self.devices[f"{base_id}:left"] = {
                    "id": f"{base_id}:left",
                    "name": f"{model_name} 左",
                    "model": model_name,
                    "kind": "airpods_left",
                    "battery": parsed["left"],
                    "charging": parsed["left_charging"],
                    "connection": "ble",
                    "online": True,
                    "last_seen": now,
                    "rssi": rssi,
                }
            if parsed["right"] is not None:
                self.devices[f"{base_id}:right"] = {
                    "id": f"{base_id}:right",
                    "name": f"{model_name} 右",
                    "model": model_name,
                    "kind": "airpods_right",
                    "battery": parsed["right"],
                    "charging": parsed["right_charging"],
                    "connection": "ble",
                    "online": True,
                    "last_seen": now,
                    "rssi": rssi,
                }
            if parsed["case"] is not None:
                self.devices[f"{base_id}:case"] = {
                    "id": f"{base_id}:case",
                    "name": "充电盒",
                    "model": model_name,
                    "kind": "airpods_case",
                    "battery": parsed["case"],
                    "charging": parsed["case_charging"],
                    "connection": "ble",
                    "online": True,
                    "last_seen": now,
                    "rssi": rssi,
                }

        # Throttle immediate BLE snapshot emits to at most once per 2s
        if time.monotonic() - self._last_ble_emit >= 2.0:
            self._last_ble_emit = time.monotonic()
            self._save_cache()
            emit_json(self.build_snapshot())

    async def start_ble_scanner(self) -> Any:
        try:
            from bleak import BleakScanner

            scanner = BleakScanner(detection_callback=self._on_ble_advertisement)
            await asyncio.wait_for(scanner.start(), timeout=6.0)
            self._last_ble_scanner_start = time.monotonic()
            self.status["bluetooth_ok"] = True
            self.status["bluetooth_note"] = "BLE 广播监听运行中（每60秒自动刷新）"
            return scanner
        except Exception as exc:
            self.status["bluetooth_ok"] = False
            msg = str(exc)
            if "POWERED_OFF" in msg or "not powered on" in msg.lower():
                self.status["bluetooth_note"] = "Windows 蓝牙开关未打开（打开后自动监测 AirPods）"
            else:
                self.status["bluetooth_note"] = f"蓝牙不可用: {msg}"
            return None

    async def refresh_ble_scanner(self, scanner: Any) -> Any:
        """Stop and restart WinRT BLE scanner with strict timeouts to prevent sleep/resume hangs."""
        if scanner is not None:
            try:
                await asyncio.wait_for(scanner.stop(), timeout=4.0)
            except Exception:
                pass
            await asyncio.sleep(0.25)
        return await self.start_ble_scanner()

    def _start_stdin_listener(self, loop: asyncio.AbstractEventLoop) -> None:
        def reader() -> None:
            try:
                for line in sys.stdin:
                    cmd = line.strip()
                    if not cmd:
                        continue
                    if cmd == "refresh":
                        self._manual_refresh = True
                        loop.call_soon_threadsafe(self._refresh_event.set)
                    elif cmd == "quit":
                        break
                    elif cmd.startswith("enable_wifi:"):
                        udid = cmd.split(":", 1)[1].strip()
                        if udid:
                            loop.call_soon_threadsafe(self._wifi_requests.put_nowait, udid)
                    elif cmd.startswith("remove_device:"):
                        dev_id = cmd.split(":", 1)[1].strip()
                        if dev_id:
                            loop.call_soon_threadsafe(self._remove_requests.put_nowait, dev_id)
                            loop.call_soon_threadsafe(self._refresh_event.set)
                    elif cmd.startswith("set_interval:"):
                        raw_sec = cmd.split(":", 1)[1].strip()
                        try:
                            sec = max(3, min(60, int(raw_sec)))
                            self._poll_interval = sec
                            loop.call_soon_threadsafe(self._refresh_event.set)
                        except Exception:
                            pass
            finally:
                # Stdin closed (parent exited) or quit requested -> shut down cleanly
                loop.call_soon_threadsafe(self._stop_event.set)
                loop.call_soon_threadsafe(self._refresh_event.set)

        t = threading.Thread(target=reader, daemon=True)
        t.start()

    async def run_once(self, ble_seconds: float = 4.0) -> None:
        scanner = await self.start_ble_scanner()
        await self.poll_ios_devices()
        if scanner is not None and ble_seconds > 0:
            await asyncio.sleep(ble_seconds)
            try:
                await scanner.stop()
            except Exception:
                pass
        self._save_cache()
        emit_json(self.build_snapshot())

    async def run_daemon(self) -> None:
        loop = asyncio.get_running_loop()
        self._start_stdin_listener(loop)
        scanner = await self.start_ble_scanner()

        # Emit cached devices immediately on boot so UI renders instantly
        emit_json(self.build_snapshot())

        try:
            while not self._stop_event.is_set():
                need_ble_refresh = (
                    scanner is None
                    or self._manual_refresh
                    or (time.monotonic() - self._last_ble_scanner_start >= BLE_SCANNER_REFRESH_SEC)
                )
                self._manual_refresh = False
                if need_ble_refresh:
                    scanner = await self.refresh_ble_scanner(scanner)

                while not self._remove_requests.empty():
                    rid = self._remove_requests.get_nowait()
                    if rid.startswith("group:airpods:"):
                        prefix = rid.replace("group:airpods:", "ble:") + ":"
                        for k in [k for k in list(self.devices.keys()) if k.startswith(prefix)]:
                            self.devices.pop(k, None)
                    else:
                        self.devices.pop(rid, None)
                    self._save_cache()

                while not self._wifi_requests.empty():
                    udid = self._wifi_requests.get_nowait()
                    await self.handle_enable_wifi(udid)

                try:
                    await asyncio.wait_for(self.poll_ios_devices(), timeout=28.0)
                except asyncio.TimeoutError:
                    sys.stderr.write("[WARN] 本轮设备轮询超时，已自动跳过等待下轮重试\n")
                except Exception as exc:
                    sys.stderr.write(f"[WARN] 本轮轮询异常: {exc}\n")
                self._save_cache()
                emit_json(self.build_snapshot())

                if self._stop_event.is_set():
                    break

                self._refresh_event.clear()
                try:
                    await asyncio.wait_for(self._refresh_event.wait(), timeout=self._poll_interval)
                except asyncio.TimeoutError:
                    pass
        finally:
            if scanner is not None:
                try:
                    await scanner.stop()
                except Exception:
                    pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Apple devices battery collector")
    parser.add_argument("--once", action="store_true", help="Run single scan and print JSON")
    parser.add_argument("--ble-seconds", type=float, default=4.0, help="BLE scan window in --once mode")
    args = parser.parse_args()

    collector = AppleBatteryCollector()
    if args.once:
        asyncio.run(collector.run_once(ble_seconds=args.ble_seconds))
    else:
        asyncio.run(collector.run_daemon())


if __name__ == "__main__":
    main()
