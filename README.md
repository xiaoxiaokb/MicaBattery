<div align="center">

# MicaBattery

**Windows 11 原生毛玻璃风格的苹果生态桌面电量小组件**

实时监控 **iPhone · iPad · Apple Watch · AirPods** 全家桶电量

[![Windows 11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6?logo=windows&logoColor=white)](https://github.com)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app)
[![Rust](https://img.shields.io/badge/Rust-Backend-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Python](https://img.shields.io/badge/Python-Collector-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-30D158.svg)](./LICENSE)

**简体中文** | [English](./README_EN.md)

<br/>

![MicaBattery Showcase](./docs/showcase.png)

</div>

---

## ✨ 为什么做 MicaBattery？

macOS 有很优秀的 [AirBattery](https://github.com/lihaoyun6/AirBattery)，但在 Windows 上一直缺少一个能**同时实时监控 iPhone、iPad、Apple Watch 和 AirPods 四件套**、且颜值在线的开源桌面组件。

**MicaBattery** 基于 **Tauri v2 + Python** 构建：
- 🚫 **无需越狱** · **无需手机安装任何 App** · **无需登录 iCloud**
- 📶 **免 Apple Bonjour 纯 Wi-Fi 无线读取**（内置多网卡 mDNS 发现 + TCP 62078 直连，兼容代理/VPN 虚拟网卡）
- 🪟 **Windows 11 原生真毛玻璃（Acrylic + DWM 圆角裁剪）**，轻量常驻桌面

---

## 🚀 核心功能

| 类别 | 功能亮点 |
| :--- | :--- |
| **四件套全支持** | **iPhone / iPad**（USB & Wi-Fi）、**Apple Watch**（经配对 iPhone 的 `companion_proxy` 读取）、**AirPods 左/右耳/充电盒/Max**（WinRT BLE 广播被动监听） |
| **苹果风双视图** | **圆环视图 / 紧凑列表**一键切换，支持 **AirPods 三合一紧凑卡片**、深浅毛玻璃主题与透明度滑块 |
| **电池体检 & 趋势** | 点击 iPhone/iPad 查看 **电池健康度、循环次数、实时功率（W）、充电器规格、预计充满时间** 以及 **24 小时电量曲线** |
| **原生常驻体验** | **多显示器（含负坐标副屏）位置记忆**、锁定防误拖、贴边吸附与自动隐藏、托盘悬停多行电量汇总、开机自启 |
| **克制防刷屏提醒** | 专属 Windows 通知中心来源与图标；支持自定义低电量（`10/15/20/30%`）与护电池充满阈值（`80/90/95/100%`），自动排除盒内左右耳 |
| **个性化管理** | 自定义设备短昵称、一键屏蔽陌生设备（如同事的 AirPods）并支持一键恢复、自定义刷新间隔（`3s / 5s / 10s / 30s`） |

---

## 📦 直接下载使用（推荐，无需编程环境）

1. 前往本仓库的 **[Releases](../../releases)** 页面，下载最新的 `MicaBattery-v1.0.0-win64.zip`。
2. 确保 Windows 已安装 Microsoft Store 的 **[Apple Devices](https://apps.microsoft.com/detail/9np83lwlpz9k)** 或 **iTunes**（仅需其内置的 `Apple Mobile Device Service` 驱动服务）。
3. 解压后直接双击 **`MicaBattery.exe`** 运行。

---

## 🔌 首次配置无线读取

1. 用数据线将 **iPhone / iPad** 连上电脑，解锁屏幕后点击 **「信任此电脑」** 并输入锁屏密码。
2. 等待几秒小组件识别出设备后，点击底栏的 **「开启 Wi-Fi 无线读取」**。
3. 提示开启成功后即可拔掉数据线：只要电脑和设备在**同一局域网 Wi-Fi** 下，就会自动无线刷新手机、平板以及配对的 **Apple Watch** 电量。
4. 打开 Windows 蓝牙开关，将 **AirPods** 开盖靠近电脑即可自动识别。

---

## 🛠️ 从源码构建与打包

环境要求：**Windows 10/11 x64** · **Node.js 18+** · **Rust (stable)** · **Python 3.10+**

```powershell
# 1. 创建 Python 采集虚拟环境并安装依赖
python -m venv collector\.venv
collector\.venv\Scripts\pip.exe install -r collector\requirements.txt pyinstaller

# 2. 安装前端依赖
npm install

# 3. 编译 Release 独立程序或一键打包免 Python 绿色便携版（输出 release\MicaBattery-v1.0.0-win64.zip）
powershell -ExecutionPolicy Bypass -File .\build_release.ps1
```

---

## 🏗️ 架构概览

```text
MicaBattery.exe (Tauri v2 · Rust)
 ├── Frameless Acrylic Window + Win11 DWM Rounded Corners
 ├── System Tray (Live Tooltip + CheckMenuItems + Autostart + Multi-Monitor Position)
 ├── Native Windows Toast Notifier (HKCU AppUserModelId)
 └── Managed Sidecar Process (NDJSON over stdin/stdout, CREATE_NO_WINDOW)
      └── apple_battery_collector.exe / collector/apple_battery_collector.py
           ├── pymobiledevice3 (usbmuxd + Direct mDNS/TCP Lockdown + CompanionProxy + Diagnostics)
           └── bleak (WinRT BLE 0x004C Continuity Proximity Pairing + 60s Anti-Throttle Refresh)
```

---

## ❓ 常见问题 (FAQ)

- **AirPods 合盖后充电盒为什么会变成“缓存”状态？**  
  AirPods 充电盒合盖几秒后蓝牙硬件会自动休眠停发广播（iPhone 原生小组件和 macOS 的 AirBattery 也是如此）。开盖、佩戴或给盒子充电唤醒时会自动实时更新；MicaBattery 默认保留 15 分钟亮显并缓存上次电量。
- **为什么不需要安装 Apple Bonjour 也能无线连 iPhone？**  
  MicaBattery 内置了原生多网卡 UDP mDNS 发现引擎（`_apple-mobdev2._tcp.local.`），自动跳过 VPN/代理虚拟网卡并直连设备 TCP 62078 端口，不依赖 Bonjour 服务。
- **公司/校园 Wi-Fi 无线连不上怎么办？**  
  部分企业/校园路由器开启了「AP 设备隔离」禁止局域网终端互访。可在同一家庭路由器下使用，或用电脑开移动热点连接。

---

## 🙏 致谢与参考

- [pymobiledevice3](https://github.com/doronz88/pymobiledevice3)
- [bleak](https://github.com/hbldh/bleak)
- [Tauri](https://github.com/tauri-apps/tauri) & [window-vibrancy](https://github.com/tauri-apps/window-vibrancy)
- 灵感参考：[lihaoyun6/AirBattery](https://github.com/lihaoyun6/AirBattery) · [SpriteOvO/AirPodsDesktop](https://github.com/SpriteOvO/AirPodsDesktop)

## 📄 License

[MIT](./LICENSE)
