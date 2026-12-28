use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, State, WebviewWindow, WindowEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(target_os = "windows")]
const AUTOSTART_REG_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const AUTOSTART_VALUE_NAME: &str = "MicaBattery";
#[cfg(target_os = "windows")]
const LEGACY_AUTOSTART_VALUE_NAME: &str = "AppleBatteryWidget";
#[cfg(target_os = "windows")]
const TOAST_APP_ID: &str = "MicaBattery.Desktop";

const EMBEDDED_ICON_PNG: &[u8] = include_bytes!("../icons/128x128.png");

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct WindowState {
    x: i32,
    y: i32,
}

struct CollectorHandle {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    latest_snapshot: Option<Value>,
    poll_interval_sec: u32,
}

struct EdgeState {
    collapsed: bool,
    expanded_x: Option<i32>,
    expanded_y: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
struct TrayCheckStates {
    rings_view: bool,
    merge_airpods: bool,
    dark_theme: bool,
    vibrancy: bool,
    always_on_top: bool,
    locked: bool,
    edge_hide: bool,
    notifications_enabled: bool,
}

struct TrayChecks {
    rings_view: CheckMenuItem<tauri::Wry>,
    merge_airpods: CheckMenuItem<tauri::Wry>,
    dark_theme: CheckMenuItem<tauri::Wry>,
    vibrancy: CheckMenuItem<tauri::Wry>,
    always_on_top: CheckMenuItem<tauri::Wry>,
    locked: CheckMenuItem<tauri::Wry>,
    edge_hide: CheckMenuItem<tauri::Wry>,
    notifications_enabled: CheckMenuItem<tauri::Wry>,
}

struct AppState {
    collector: Arc<Mutex<CollectorHandle>>,
    edge: Arc<Mutex<EdgeState>>,
    tray_checks: Arc<Mutex<Option<TrayChecks>>>,
}

fn app_data_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    let dir = base.join("MicaBattery");
    let _ = fs::create_dir_all(&dir);

    // One-time seamless migration from legacy AppleBatteryWidget folder
    let legacy = base.join("AppleBatteryWidget");
    if legacy.exists() {
        for fname in ["window_state.json", "cache.json", "history.json"] {
            let src = legacy.join(fname);
            let dst = dir.join(fname);
            if src.exists() && !dst.exists() {
                let _ = fs::copy(&src, &dst);
            }
        }
    }
    dir
}

#[cfg(target_os = "windows")]
fn ensure_toast_app_id_registered() {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let icon_path = app_data_dir().join("app_icon.png");
    if !icon_path.exists() {
        let _ = fs::write(&icon_path, EMBEDDED_ICON_PNG);
    }

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let subkey = format!(r"Software\Classes\AppUserModelId\{}", TOAST_APP_ID);
    if let Ok((key, _)) = hkcu.create_subkey(&subkey) {
        let _ = key.set_value("DisplayName", &"MicaBattery");
        let _ = key.set_value("IconUri", &icon_path.to_string_lossy().to_string());
        let _ = key.set_value("IconBackgroundColor", &"FF181A20");
    }
}

#[cfg(not(target_os = "windows"))]
fn ensure_toast_app_id_registered() {}

fn window_state_path() -> PathBuf {
    app_data_dir().join("window_state.json")
}

fn load_window_state() -> Option<WindowState> {
    let raw = fs::read_to_string(window_state_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_window_state(x: i32, y: i32) {
    let state = WindowState { x, y };
    if let Ok(json) = serde_json::to_string_pretty(&state) {
        let _ = fs::write(window_state_path(), json);
    }
}

#[cfg(target_os = "windows")]
fn is_autostart_enabled() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(key) = hkcu.open_subkey(AUTOSTART_REG_PATH) {
        let val: Result<String, _> = key.get_value(AUTOSTART_VALUE_NAME);
        return val.map(|s| !s.trim().is_empty()).unwrap_or(false);
    }
    false
}

#[cfg(not(target_os = "windows"))]
fn is_autostart_enabled() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn write_autostart(enabled: bool) -> Result<bool, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey(AUTOSTART_REG_PATH)
        .map_err(|e| format!("无法访问启动项注册表: {}", e))?;
    if enabled {
        let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径: {}", e))?;
        let val = format!("\"{}\"", exe.to_string_lossy());
        let _ = key.delete_value(LEGACY_AUTOSTART_VALUE_NAME);
        key.set_value(AUTOSTART_VALUE_NAME, &val)
            .map_err(|e| format!("写入开机自启失败: {}", e))?;
        Ok(true)
    } else {
        let _ = key.delete_value(LEGACY_AUTOSTART_VALUE_NAME);
        let _ = key.delete_value(AUTOSTART_VALUE_NAME);
        Ok(false)
    }
}

#[cfg(not(target_os = "windows"))]
fn write_autostart(_enabled: bool) -> Result<bool, String> {
    Ok(false)
}

#[cfg(target_os = "windows")]
fn apply_win11_rounded_corners(win: &WebviewWindow, rounded: bool) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
    };
    if let Ok(hwnd) = win.hwnd() {
        let pref = if rounded { DWMWCP_ROUND } else { DWMWCP_DONOTROUND };
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0 as _,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &pref as *const _ as *const _,
                std::mem::size_of_val(&pref) as u32,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_win11_rounded_corners(_win: &WebviewWindow, _rounded: bool) {}

#[cfg(target_os = "windows")]
fn apply_window_vibrancy_inner(win: &WebviewWindow, enabled: bool, theme: &str, opacity: f64) {
    if enabled {
        apply_win11_rounded_corners(win, true);
        let alpha = ((opacity.clamp(0.45, 0.96) * 0.82) * 255.0).round() as u8;
        let tint = if theme == "light" {
            (244, 246, 252, alpha)
        } else {
            (22, 24, 30, alpha)
        };
        let _ = window_vibrancy::apply_acrylic(win, Some(tint));
    } else {
        let _ = window_vibrancy::clear_acrylic(win);
        apply_win11_rounded_corners(win, false);
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_window_vibrancy_inner(_win: &WebviewWindow, _enabled: bool, _theme: &str, _opacity: f64) {}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn find_collector_command() -> Option<(PathBuf, Vec<String>, PathBuf)> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("apple_battery_collector.exe");
            if bundled.exists() {
                return Some((bundled, vec![], dir.to_path_buf()));
            }
            candidates.push(dir.to_path_buf());
            if let Some(p1) = dir.parent() {
                candidates.push(p1.to_path_buf());
                if let Some(p2) = p1.parent() {
                    candidates.push(p2.to_path_buf());
                    if let Some(p3) = p2.parent() {
                        candidates.push(p3.to_path_buf());
                    }
                }
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            candidates.push(p.to_path_buf());
        }
    }

    for base in candidates {
        let script = base.join("collector").join("apple_battery_collector.py");
        if script.exists() {
            let venv_py = base
                .join("collector")
                .join(".venv")
                .join("Scripts")
                .join("python.exe");
            let python_bin = if venv_py.exists() {
                venv_py
            } else {
                PathBuf::from("python")
            };
            return Some((
                python_bin,
                vec!["-u".to_string(), script.to_string_lossy().to_string()],
                base,
            ));
        }
    }

    None
}

fn send_collector_line(state: &Arc<Mutex<CollectorHandle>>, line: &str) -> Result<(), String> {
    let mut guard = state
        .lock()
        .map_err(|_| "Collector state poisoned".to_string())?;
    if let Some(stdin) = guard.stdin.as_mut() {
        writeln!(stdin, "{}", line).map_err(|e| format!("Failed writing to collector: {}", e))?;
        let _ = stdin.flush();
        Ok(())
    } else {
        Err("Collector process is not running".to_string())
    }
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn kill_process_tree(child: &mut Child) {
    let pid = child.id();
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _ = cmd.status();
    }
    let _ = child.kill();
}

fn spawn_collector_loop(app: AppHandle, state: Arc<Mutex<CollectorHandle>>) {
    let last_heartbeat = Arc::new(AtomicU64::new(now_unix_secs()));

    // Watchdog thread: if collector stops emitting snapshots for > 65s (e.g. WinRT deadlock after OS sleep/resume),
    // terminate its entire process tree so the loop below immediately respawns a fresh collector.
    {
        let wd_state = state.clone();
        let wd_hb = last_heartbeat.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(10));
            let hb = wd_hb.load(Ordering::Relaxed);
            if hb == 0 {
                continue;
            }
            let age = now_unix_secs().saturating_sub(hb);
            let max_silence = wd_state
                .lock()
                .ok()
                .map(|g| (g.poll_interval_sec as u64).max(10) * 2 + 45)
                .unwrap_or(65);
            if age > max_silence {
                if let Ok(mut guard) = wd_state.lock() {
                    if let Some(child) = guard.child.as_mut() {
                        kill_process_tree(child);
                        wd_hb.store(now_unix_secs(), Ordering::Relaxed);
                    }
                }
            }
        });
    }

    thread::spawn(move || loop {
        let Some((program, args, workdir)) = find_collector_command() else {
            let _ = app.emit(
                "collector-log",
                "未找到 collector/apple_battery_collector.py",
            );
            thread::sleep(Duration::from_secs(5));
            continue;
        };

        let mut cmd = Command::new(&program);
        cmd.args(&args)
            .current_dir(&workdir)
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        match cmd.spawn() {
            Ok(mut child) => {
                last_heartbeat.store(now_unix_secs(), Ordering::Relaxed);
                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                let stdin = child.stdin.take();

                if let Ok(mut guard) = state.lock() {
                    guard.child = Some(child);
                    guard.stdin = stdin;
                    let interval = guard.poll_interval_sec;
                    if let Some(st) = guard.stdin.as_mut() {
                        let _ = writeln!(st, "set_interval:{}", interval);
                        let _ = st.flush();
                    }
                }

                if let Some(err_pipe) = stderr {
                    let app_err = app.clone();
                    thread::spawn(move || {
                        let reader = BufReader::new(err_pipe);
                        for line in reader.lines().map_while(Result::ok) {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() && trimmed.starts_with("[WARN]") {
                                let _ = app_err.emit("collector-log", trimmed.to_string());
                            }
                        }
                    });
                }

                if let Some(out_pipe) = stdout {
                    let reader = BufReader::new(out_pipe);
                    for line in reader.lines().map_while(Result::ok) {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        if let Ok(json_val) = serde_json::from_str::<Value>(trimmed) {
                            last_heartbeat.store(now_unix_secs(), Ordering::Relaxed);
                            let msg_type = json_val
                                .get("type")
                                .and_then(|v| v.as_str())
                                .unwrap_or("snapshot");
                            if msg_type == "info" {
                                if let Some(msg) = json_val.get("message").and_then(|v| v.as_str())
                                {
                                    let _ = app.emit("collector-log", msg.to_string());
                                }
                            } else {
                                if let Ok(mut guard) = state.lock() {
                                    guard.latest_snapshot = Some(json_val.clone());
                                }
                                let _ = app.emit("battery-snapshot", json_val);
                            }
                        }
                    }
                }

                if let Ok(mut guard) = state.lock() {
                    guard.stdin = None;
                    if let Some(mut c) = guard.child.take() {
                        kill_process_tree(&mut c);
                        let _ = c.wait();
                    }
                }
            }
            Err(e) => {
                let _ = app.emit("collector-log", format!("启动采集进程失败: {}", e));
            }
        }

        thread::sleep(Duration::from_secs(3));
    });
}

#[tauri::command]
fn get_latest_snapshot(state: State<'_, AppState>) -> Option<Value> {
    state
        .collector
        .lock()
        .ok()
        .and_then(|g| g.latest_snapshot.clone())
}

#[tauri::command]
fn request_refresh(state: State<'_, AppState>) -> Result<(), String> {
    send_collector_line(&state.collector, "refresh")
}

#[tauri::command]
fn enable_wifi_sync(udid: String, state: State<'_, AppState>) -> Result<(), String> {
    send_collector_line(&state.collector, &format!("enable_wifi:{}", udid))
}

#[tauri::command]
fn remove_device(id: String, state: State<'_, AppState>) -> Result<(), String> {
    send_collector_line(&state.collector, &format!("remove_device:{}", id))
}

#[tauri::command]
fn set_poll_interval(seconds: u32, state: State<'_, AppState>) -> Result<(), String> {
    let clamped = seconds.clamp(3, 60);
    if let Ok(mut guard) = state.collector.lock() {
        guard.poll_interval_sec = clamped;
    }
    let _ = send_collector_line(&state.collector, &format!("set_interval:{}", clamped));
    Ok(())
}

#[tauri::command]
fn get_autostart() -> bool {
    is_autostart_enabled()
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<bool, String> {
    write_autostart(enabled)
}

#[tauri::command]
fn set_vibrancy(app: AppHandle, enabled: bool, theme: String, opacity: f64) {
    if let Some(win) = app.get_webview_window("main") {
        apply_window_vibrancy_inner(&win, enabled, &theme, opacity);
    }
}

#[tauri::command]
fn update_tray_tooltip(app: AppHandle, text: String) {
    if let Some(tray) = app.tray_by_id("mica-battery-tray") {
        // Windows tray tooltips support up to 127 UTF-16 code units cleanly
        let clipped: String = text.chars().take(124).collect();
        let _ = tray.set_tooltip(Some(clipped));
    }
}

#[tauri::command]
fn sync_tray_checks(state: State<'_, AppState>, checks: TrayCheckStates) {
    if let Ok(guard) = state.tray_checks.lock() {
        if let Some(tc) = guard.as_ref() {
            let _ = tc.rings_view.set_checked(checks.rings_view);
            let _ = tc.merge_airpods.set_checked(checks.merge_airpods);
            let _ = tc.dark_theme.set_checked(checks.dark_theme);
            let _ = tc.vibrancy.set_checked(checks.vibrancy);
            let _ = tc.always_on_top.set_checked(checks.always_on_top);
            let _ = tc.locked.set_checked(checks.locked);
            let _ = tc.edge_hide.set_checked(checks.edge_hide);
            let _ = tc.notifications_enabled.set_checked(checks.notifications_enabled);
        }
    }
}

#[tauri::command]
fn send_notification(title: String, body: String) {
    #[cfg(target_os = "windows")]
    {
        ensure_toast_app_id_registered();
        let t = xml_escape(&title);
        let b = xml_escape(&body);
        let icon_uri = xml_escape(&app_data_dir().join("app_icon.png").to_string_lossy());
        thread::spawn(move || {
            let ps = format!(
                "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
                 [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null; \
                 $xml = '<toast><visual><binding template=\"ToastGeneric\"><image placement=\"appLogoOverride\" hint-crop=\"circle\" src=\"{}\"/><text>{}</text><text>{}</text></binding></visual></toast>'; \
                 $doc = New-Object Windows.Data.Xml.Dom.XmlDocument; $doc.LoadXml($xml); \
                 $toast = [Windows.UI.Notifications.ToastNotification]::new($doc); \
                 [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{}').Show($toast);",
                icon_uri, t, b, TOAST_APP_ID
            );
            let mut cmd = Command::new("powershell.exe");
            cmd.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let _ = cmd.status();
        });
    }
}

#[tauri::command]
fn snap_to_screen_edge(app: AppHandle) -> String {
    let Some(win) = app.get_webview_window("main") else {
        return "none".to_string();
    };
    let Ok(Some(monitor)) = win.current_monitor() else {
        return "none".to_string();
    };
    let Ok(pos) = win.outer_position() else {
        return "none".to_string();
    };
    let Ok(size) = win.outer_size() else {
        return "none".to_string();
    };

    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let left_edge = mon_pos.x;
    let right_edge = mon_pos.x + mon_size.width as i32;
    let top_edge = mon_pos.y;
    let bottom_edge = mon_pos.y + mon_size.height as i32;

    let snap_threshold = 36;
    let margin = 8;
    let mut new_x = pos.x;
    let new_y = pos.y.clamp(top_edge + margin, (bottom_edge - size.height as i32 - margin).max(top_edge));
    let mut docked = "none".to_string();

    if (pos.x - left_edge).abs() <= snap_threshold {
        new_x = left_edge + margin;
        docked = "left".to_string();
    } else if (right_edge - (pos.x + size.width as i32)).abs() <= snap_threshold {
        new_x = right_edge - size.width as i32 - margin;
        docked = "right".to_string();
    }

    if new_x != pos.x || new_y != pos.y {
        let _ = win.set_position(PhysicalPosition::new(new_x, new_y));
        save_window_state(new_x, new_y);
    }

    docked
}

#[tauri::command]
fn detect_docked_edge(app: AppHandle) -> String {
    let Some(win) = app.get_webview_window("main") else {
        return "none".to_string();
    };
    let Ok(Some(monitor)) = win.current_monitor() else {
        return "none".to_string();
    };
    let Ok(pos) = win.outer_position() else {
        return "none".to_string();
    };
    let Ok(size) = win.outer_size() else {
        return "none".to_string();
    };
    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let left_edge = mon_pos.x;
    let right_edge = mon_pos.x + mon_size.width as i32;

    if (pos.x - left_edge).abs() <= 44 {
        "left".to_string()
    } else if (right_edge - (pos.x + size.width as i32)).abs() <= 44 {
        "right".to_string()
    } else {
        "none".to_string()
    }
}

#[tauri::command]
fn set_edge_collapsed(app: AppHandle, state: State<'_, AppState>, collapsed: bool, edge: String) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(Some(monitor)) = win.current_monitor() else {
        return;
    };
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let Ok(size) = win.outer_size() else {
        return;
    };
    let Ok(mut edge_guard) = state.edge.lock() else {
        return;
    };

    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let left_edge = mon_pos.x;
    let right_edge = mon_pos.x + mon_size.width as i32;
    let peek_px = 14;

    if collapsed && !edge_guard.collapsed {
        edge_guard.expanded_x = Some(pos.x);
        edge_guard.expanded_y = Some(pos.y);
        edge_guard.collapsed = true;

        let target_x = if edge == "left" {
            left_edge - size.width as i32 + peek_px
        } else {
            right_edge - peek_px
        };
        let _ = win.set_position(PhysicalPosition::new(target_x, pos.y));
    } else if !collapsed && edge_guard.collapsed {
        let target_x = edge_guard.expanded_x.unwrap_or_else(|| {
            if edge == "left" {
                left_edge + 8
            } else {
                right_edge - size.width as i32 - 8
            }
        });
        let target_y = edge_guard.expanded_y.unwrap_or(pos.y);
        edge_guard.collapsed = false;
        let _ = win.set_position(PhysicalPosition::new(target_x, target_y));
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(true);
        if visible {
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

fn restore_saved_position(win: &WebviewWindow) {
    let Some(saved) = load_window_state() else {
        return;
    };
    let win_w = win.outer_size().map(|s| s.width as i32).unwrap_or(360);
    let win_h = win.outer_size().map(|s| s.height as i32).unwrap_or(240);

    // Search across ALL connected monitors (handles secondary monitors with negative coordinates)
    let target_monitor = win
        .available_monitors()
        .ok()
        .and_then(|monitors| {
            // 1) Monitor whose bounds contain the saved center point (or top-left)
            let cx = saved.x + win_w / 2;
            let cy = saved.y + win_h / 2;
            monitors
                .iter()
                .find(|m| {
                    let p = m.position();
                    let s = m.size();
                    cx >= p.x && cx < p.x + s.width as i32 && cy >= p.y && cy < p.y + s.height as i32
                })
                .or_else(|| {
                    monitors.iter().find(|m| {
                        let p = m.position();
                        let s = m.size();
                        saved.x >= p.x
                            && saved.x < p.x + s.width as i32
                            && saved.y >= p.y
                            && saved.y < p.y + s.height as i32
                    })
                })
                .cloned()
        })
        .or_else(|| win.current_monitor().ok().flatten());

    if let Some(monitor) = target_monitor {
        let mon_pos = monitor.position();
        let mon_size = monitor.size();
        let max_x = (mon_pos.x + mon_size.width as i32 - win_w).max(mon_pos.x);
        let max_y = (mon_pos.y + mon_size.height as i32 - win_h).max(mon_pos.y);
        let clamped_x = saved.x.clamp(mon_pos.x, max_x);
        let clamped_y = saved.y.clamp(mon_pos.y, max_y);
        let _ = win.set_position(PhysicalPosition::new(clamped_x, clamped_y));
    }
}

pub fn run() {
    let collector_state = Arc::new(Mutex::new(CollectorHandle {
        child: None,
        stdin: None,
        latest_snapshot: None,
        poll_interval_sec: 5,
    }));
    let edge_state = Arc::new(Mutex::new(EdgeState {
        collapsed: false,
        expanded_x: None,
        expanded_y: None,
    }));
    let tray_checks_state: Arc<Mutex<Option<TrayChecks>>> = Arc::new(Mutex::new(None));

    let collector_for_setup = collector_state.clone();
    let collector_for_exit = collector_state.clone();
    let edge_for_events = edge_state.clone();
    let tray_checks_for_setup = tray_checks_state.clone();

    let app = tauri::Builder::default()
        .manage(AppState {
            collector: collector_state,
            edge: edge_state,
            tray_checks: tray_checks_state,
        })
        .invoke_handler(tauri::generate_handler![
            get_latest_snapshot,
            request_refresh,
            enable_wifi_sync,
            remove_device,
            set_poll_interval,
            get_autostart,
            set_autostart,
            set_vibrancy,
            update_tray_tooltip,
            sync_tray_checks,
            send_notification,
            snap_to_screen_edge,
            detect_docked_edge,
            set_edge_collapsed
        ])
        .setup(move |app| {
            ensure_toast_app_id_registered();

            if let Some(win) = app.get_webview_window("main") {
                restore_saved_position(&win);
                let edge_ref = edge_for_events.clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::Moved(pos) = event {
                        let is_collapsed = edge_ref
                            .lock()
                            .map(|g| g.collapsed)
                            .unwrap_or(false);
                        if !is_collapsed {
                            save_window_state(pos.x, pos.y);
                        }
                    }
                });
            }

            let toggle_item =
                MenuItem::with_id(app, "toggle", "显示 / 隐藏小组件", true, None::<&str>)?;
            let view_item =
                CheckMenuItem::with_id(app, "toggle-view", "圆环视图", true, false, None::<&str>)?;
            let airpods_merge_item = CheckMenuItem::with_id(
                app,
                "toggle-merge-airpods",
                "AirPods 三合一显示",
                true,
                true,
                None::<&str>,
            )?;
            let theme_item = CheckMenuItem::with_id(
                app,
                "toggle-theme",
                "深色毛玻璃主题",
                true,
                true,
                None::<&str>,
            )?;
            let vibrancy_item = CheckMenuItem::with_id(
                app,
                "toggle-vibrancy",
                "Win11 原生毛玻璃",
                true,
                true,
                None::<&str>,
            )?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let pin_item =
                CheckMenuItem::with_id(app, "toggle-pin", "窗口置顶", true, true, None::<&str>)?;
            let lock_item =
                CheckMenuItem::with_id(app, "toggle-lock", "锁定位置", true, false, None::<&str>)?;
            let edge_hide_item = CheckMenuItem::with_id(
                app,
                "toggle-edge-hide",
                "贴边自动隐藏",
                true,
                false,
                None::<&str>,
            )?;
            let notify_item = CheckMenuItem::with_id(
                app,
                "toggle-notify",
                "低电量 / 充满提醒",
                true,
                true,
                None::<&str>,
            )?;
            let open_settings_item =
                MenuItem::with_id(app, "open-settings", "自定义提醒阈值...", true, None::<&str>)?;
            let autostart_checked = is_autostart_enabled();
            let autostart_item = CheckMenuItem::with_id(
                app,
                "toggle-autostart",
                "开机自动启动",
                true,
                autostart_checked,
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let refresh_item =
                MenuItem::with_id(app, "refresh", "立即刷新电量", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

            if let Ok(mut guard) = tray_checks_for_setup.lock() {
                *guard = Some(TrayChecks {
                    rings_view: view_item.clone(),
                    merge_airpods: airpods_merge_item.clone(),
                    dark_theme: theme_item.clone(),
                    vibrancy: vibrancy_item.clone(),
                    always_on_top: pin_item.clone(),
                    locked: lock_item.clone(),
                    edge_hide: edge_hide_item.clone(),
                    notifications_enabled: notify_item.clone(),
                });
            }

            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &view_item,
                    &airpods_merge_item,
                    &theme_item,
                    &vibrancy_item,
                    &sep1,
                    &pin_item,
                    &lock_item,
                    &edge_hide_item,
                    &notify_item,
                    &open_settings_item,
                    &autostart_item,
                    &sep2,
                    &refresh_item,
                    &quit_item,
                ],
            )?;

            let autostart_handle = autostart_item.clone();

            let mut tray_builder = TrayIconBuilder::with_id("mica-battery-tray")
                .menu(&menu)
                .tooltip("MicaBattery")
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "toggle" => toggle_main_window(app),
                    "toggle-view" => {
                        let _ = app.emit("tray-action", "toggle-view");
                    }
                    "toggle-merge-airpods" => {
                        let _ = app.emit("tray-action", "toggle-merge-airpods");
                    }
                    "toggle-theme" => {
                        let _ = app.emit("tray-action", "toggle-theme");
                    }
                    "toggle-vibrancy" => {
                        let _ = app.emit("tray-action", "toggle-vibrancy");
                    }
                    "toggle-pin" => {
                        let _ = app.emit("tray-action", "toggle-pin");
                    }
                    "toggle-lock" => {
                        let _ = app.emit("tray-action", "toggle-lock");
                    }
                    "toggle-edge-hide" => {
                        let _ = app.emit("tray-action", "toggle-edge-hide");
                    }
                    "toggle-notify" => {
                        let _ = app.emit("tray-action", "toggle-notify");
                    }
                    "open-settings" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app.emit("tray-action", "open-settings");
                    }
                    "toggle-autostart" => {
                        let next = !is_autostart_enabled();
                        if let Ok(actual) = write_autostart(next) {
                            let _ = autostart_handle.set_checked(actual);
                            let msg = if actual {
                                "已开启 Windows 开机自动启动"
                            } else {
                                "已关闭开机自动启动"
                            };
                            let _ = app.emit("collector-log", msg.to_string());
                        }
                    }
                    "refresh" => {
                        let _ = app.emit("tray-action", "refresh");
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder.build(app)?;

            spawn_collector_loop(app.handle().clone(), collector_for_setup.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = collector_for_exit.lock() {
                if let Some(stdin) = guard.stdin.as_mut() {
                    let _ = writeln!(stdin, "quit");
                    let _ = stdin.flush();
                }
                guard.stdin = None;
                if let Some(mut child) = guard.child.take() {
                    kill_process_tree(&mut child);
                }
            }
        }
    });
}
