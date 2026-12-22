<div align="center">

# MicaBattery

**A Windows 11 Native Frosted-Glass Desktop Battery Widget for the Apple Ecosystem**

Monitor **iPhone · iPad · Apple Watch · AirPods** battery levels live on your Windows desktop.

[![Windows 11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6?logo=windows&logoColor=white)](https://github.com)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app)
[![Rust](https://img.shields.io/badge/Rust-Backend-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Python](https://img.shields.io/badge/Python-Collector-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-30D158.svg)](./LICENSE)

[简体中文](./README.md) | **English**

<br/>

![MicaBattery Showcase](./docs/showcase.png)

</div>

---

## ✨ Highlights

- **Full Apple Ecosystem Coverage on Windows**
  - **iPhone & iPad**: USB & **Bonjour-free Wi-Fi** polling (built-in multi-NIC mDNS + direct TCP 62078 lockdown, resilient against VPN/proxy virtual adapters).
  - **Apple Watch**: Indirectly read through the paired iPhone via `com.apple.companion_proxy` — no jailbreak, no iOS companion app, no iCloud login required.
  - **AirPods (Left / Right / Case / Max)**: Passive WinRT BLE listening for Apple Continuity Proximity Pairing (`0x004C`) with automatic 60-second anti-throttle scanner refresh.
- **Native Windows 11 Visual Craft**
  - Real Windows 11 Acrylic blur + DWM native rounded corners, Dark/Light themes, opacity slider.
  - Switchable **iOS Rings Grid** and **Compact List** views with **3-in-1 merged AirPods card**.
- **Battery Health, Charging ETA & 24h Trend Chart**
  - Click any iPhone/iPad card to inspect **Battery Health %, Cycle Count, Live Power (W), Adapter Specs, Time-to-Full ETA**, and a **24-hour gradient trend chart**.
- **Everyday Desktop Ergonomics**
  - Multi-monitor position memory (including negative-coordinate secondary monitors), lock-position mode, edge snapping & auto edge-hide.
  - System tray live multi-line tooltip, two-way synced checkmarks, one-click Windows autostart.
  - Native Windows Toast notifications under MicaBattery's own `AppUserModelId` with customizable low-battery (`10/15/20/30%`) and battery-care full-charge thresholds (`80/90/95/100%`), custom device aliases, and device ignore/restore.

---

## 📦 Quick Start (Portable Binary — No Runtime Needed)

1. Download the latest `MicaBattery-v1.0.0-win64.zip` from **[Releases](../../releases)**.
2. Make sure **[Apple Devices](https://apps.microsoft.com/detail/9np83lwlpz9k)** (Microsoft Store) or **iTunes** is installed on Windows (for `Apple Mobile Device Service`).
3. Extract the zip and run **`MicaBattery.exe`**.

### First-Time Wireless Setup
1. Connect your **iPhone / iPad** via USB, unlock the device, tap **Trust This Computer**, and enter your passcode.
2. Click **Enable Wi-Fi Sync** in the bottom bar of MicaBattery.
3. Unplug the cable — your iPhone, iPad, and paired **Apple Watch** will automatically update over your local Wi-Fi network.
4. Turn on Windows Bluetooth and open your **AirPods** lid near your PC to detect them.

---

## 🛠️ Build From Source

Prerequisites: **Windows 10/11 x64**, **Node.js 18+**, **Rust (stable)**, **Python 3.10+**

```powershell
# 1. Setup Python collector environment
python -m venv collector\.venv
collector\.venv\Scripts\pip.exe install -r collector\requirements.txt pyinstaller

# 2. Install frontend packages
npm install

# 3. Build standalone portable release zip (release\MicaBattery-v1.0.0-win64.zip)
powershell -ExecutionPolicy Bypass -File .\build_release.ps1
```

---

## 📄 License

[MIT](./LICENSE)
