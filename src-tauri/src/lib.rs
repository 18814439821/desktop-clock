use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{ContextMenu, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, Position, WebviewWindow, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

const MAIN_WINDOW: &str = "main";

/// 窗口位置 + 尺寸。尺寸是 0.2.0 之后才记的，旧文件里没有就当没存过，
/// 让窗口按配置里的基准尺寸起来（所以 w/h 是 Option，配 serde default）。
/// `x/y` 是物理像素（和 Win32 一致），`w/h` 是**逻辑像素**（跨 DPI 才稳定）。
#[derive(Serialize, Deserialize, Clone, Copy)]
struct SavedFrame {
    x: i32,
    y: i32,
    #[serde(default)]
    w: Option<u32>,
    #[serde(default)]
    h: Option<u32>,
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct WindowModePayload {
    on_top: bool,
    click_through: bool,
}

/// 窗口层级与穿透状态。由托盘、全局快捷键、前端命令三处共同修改，
/// 所以统一收在这里，改完再广播一次给前端，避免前端界面与真实状态脱节。
struct WindowMode {
    on_top: Mutex<bool>,
    click_through: Mutex<bool>,
}

impl WindowMode {
    fn new() -> Self {
        Self {
            on_top: Mutex::new(true),
            click_through: Mutex::new(false),
        }
    }

    fn snapshot(&self) -> WindowModePayload {
        WindowModePayload {
            on_top: *self.on_top.lock().unwrap(),
            click_through: *self.click_through.lock().unwrap(),
        }
    }
}

struct PositionTracker {
    pending: Mutex<Option<SavedFrame>>,
    worker_running: Mutex<bool>,
    /// 面板展开时窗口比卡片多出来的宽度（物理像素）。落盘时扣掉这一段，
    /// 否则「开着设置直接退出」会让下次启动得到一张比卡片宽一圈的窗口。
    reserve_w: Mutex<u32>,
    /// 同上，面板改成上下展开时多出来的是高度
    reserve_h: Mutex<u32>,
}

impl PositionTracker {
    fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            worker_running: Mutex::new(false),
            reserve_w: Mutex::new(0),
            reserve_h: Mutex::new(0),
        }
    }
}

// ---------- 窗口位置 / 尺寸持久化 ----------

fn state_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("window-state.json"))
}

fn persist_frame(app: &AppHandle, frame: SavedFrame) {
    if let Some(path) = state_file(app) {
        if let Ok(body) = serde_json::to_string(&frame) {
            let _ = fs::write(path, body);
        }
    }
}

fn restore_frame(app: &AppHandle) -> Option<SavedFrame> {
    let path = state_file(app)?;
    let text = fs::read_to_string(path).ok()?;
    // 手工编辑过 / 被 PowerShell 以带 BOM 的方式写过时，开头的 U+FEFF 会让
    // serde_json 直接解析失败 —— 表现为「位置和尺寸都像没存过」，很容易误判
    serde_json::from_str::<SavedFrame>(text.trim_start_matches('\u{feff}')).ok()
}

/// 位置和尺寸一起取，保证落盘的那一份是同一时刻的。
/// 取 `tauri::Window` 而不是 WebviewWindow：on_window_event 给的就是前者。
///
/// 尺寸必须换算成**逻辑像素**再存：物理像素带着保存时那块屏幕的 DPI，
/// 换到另一块缩放比不同的屏幕（或窗口在启动时先落在主屏、随后被挪走）时，
/// 系统会为保持逻辑尺寸再缩放一次 —— 于是每次启动都被缩小一次，层层复利。
fn snapshot_frame(window: &tauri::Window) -> Option<SavedFrame> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let factor = window.scale_factor().unwrap_or(1.0).max(0.1);
    let tracker = window.app_handle().state::<PositionTracker>();
    let reserve_w = *tracker.reserve_w.lock().unwrap();
    let reserve_h = *tracker.reserve_h.lock().unwrap();
    let logical = |px: u32| ((px as f64 / factor).round() as u32).max(1);
    Some(SavedFrame {
        x: position.x,
        y: position.y,
        w: Some(logical(size.width.saturating_sub(reserve_w))),
        h: Some(logical(size.height.saturating_sub(reserve_h))),
    })
}

/// 拖动/拉伸时 Moved / Resized 事件按像素触发，直接写盘就是每秒几十次 IO。
/// 这里「记住最新值 + 500ms 静默后落盘」，且只保留一个后台线程。
fn schedule_save(app: AppHandle) {
    {
        let tracker = app.state::<PositionTracker>();
        let mut running = tracker.worker_running.lock().unwrap();
        if *running {
            return;
        }
        *running = true;
    }

    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        let tracker = app.state::<PositionTracker>();
        let next = tracker.pending.lock().unwrap().take();
        match next {
            Some(frame) => persist_frame(&app, frame),
            None => {
                *tracker.worker_running.lock().unwrap() = false;
                break;
            }
        }
    });
}

fn queue_frame(app: &AppHandle, frame: SavedFrame) {
    *app.state::<PositionTracker>().pending.lock().unwrap() = Some(frame);
    schedule_save(app.clone());
}

// ---------- 窗口层级 ----------

/// 置顶 / 贴桌面统一走 Win32，不使用 Tauri 的 set_always_on_top。
///
/// 原因：tao 内部缓存了 always_on_top 状态，只在「请求值与缓存不同」时才真正调
/// SetWindowPos。而我们贴桌面时是直接改 z 序的，tao 的缓存并不知道，
/// 于是后来请求「置顶」时它会认为状态没变、直接跳过，导致窗口再也回不到置顶。
#[cfg(windows)]
fn set_z_order(window: &WebviewWindow, on_top: bool) {
    use std::ffi::c_void;

    const HWND_TOPMOST: isize = -1;
    const HWND_NOTOPMOST: isize = -2;
    const HWND_BOTTOM: isize = 1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;

    extern "system" {
        fn SetWindowPos(
            hwnd: *mut c_void,
            insert_after: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
    }

    match window.hwnd() {
        Ok(hwnd) => {
            let raw = hwnd.0 as *mut c_void;
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
            unsafe {
                if on_top {
                    // 窗口被压到 z 序底部之后，直接 HWND_TOPMOST 会被系统忽略
                    // （返回成功但样式位不变）。必须先回到普通层级再置顶。
                    SetWindowPos(raw, HWND_NOTOPMOST as *mut c_void, 0, 0, 0, 0, flags);
                    SetWindowPos(raw, HWND_TOPMOST as *mut c_void, 0, 0, 0, 0, flags);
                } else {
                    SetWindowPos(raw, HWND_BOTTOM as *mut c_void, 0, 0, 0, 0, flags);
                }
            }
        }
        Err(_) => {}
    }
}

#[cfg(not(windows))]
fn set_z_order(_window: &WebviewWindow, _on_top: bool) {}

/// 鼠标穿透直接改扩展样式：WS_EX_TRANSPARENT 让鼠标事件落到下层窗口。
/// 必须同时带上 WS_EX_LAYERED，否则部分系统版本上不起作用。
#[cfg(windows)]
fn set_ignore_cursor_events(window: &WebviewWindow, enabled: bool) {
    use std::ffi::c_void;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_LAYERED: i32 = 0x0008_0000;
    const WS_EX_TRANSPARENT: i32 = 0x0000_0020;

    extern "system" {
        fn GetWindowLongW(hwnd: *mut c_void, index: i32) -> i32;
        fn SetWindowLongW(hwnd: *mut c_void, index: i32, value: i32) -> i32;
    }

    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as *mut c_void;
        unsafe {
            let mut style = GetWindowLongW(raw, GWL_EXSTYLE);
            if enabled {
                style |= WS_EX_LAYERED | WS_EX_TRANSPARENT;
            } else {
                style &= !WS_EX_TRANSPARENT;
            }
            SetWindowLongW(raw, GWL_EXSTYLE, style);
        }
    }
}

#[cfg(not(windows))]
fn set_ignore_cursor_events(_window: &WebviewWindow, _enabled: bool) {}

fn broadcast_mode(app: &AppHandle) {
    let payload = app.state::<WindowMode>().snapshot();
    let _ = app.emit("clock:window-mode", payload);
}

fn apply_pin_mode(app: &AppHandle, on_top: bool) {
    // 状态没变就不动窗口，也不广播：前端会因为收到事件再回写状态，
    // 一旦无条件广播就很容易和前端形成回环
    let state = app.state::<WindowMode>();
    let previous = {
        let mut current = state.on_top.lock().unwrap();
        let previous = *current;
        *current = on_top;
        previous
    };
    if previous == on_top {
        return;
    }

    // z 序调整派发到主线程执行：全局快捷键的回调跑在独立线程上，
    // 在非窗口所属线程改窗口层级，系统有时会静默忽略
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window(MAIN_WINDOW) {
            set_z_order(&window, on_top);
        }
    });

    broadcast_mode(app);
    sync_tray(app);
}

fn apply_click_through(app: &AppHandle, enabled: bool) {
    let state = app.state::<WindowMode>();
    let previous = {
        let mut current = state.click_through.lock().unwrap();
        let previous = *current;
        *current = enabled;
        previous
    };
    if previous == enabled {
        return;
    }

    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        set_ignore_cursor_events(&window, enabled);
    }
    broadcast_mode(app);
    sync_tray(app);
}

#[tauri::command]
fn set_pin_mode(app: AppHandle, on_top: bool) {
    apply_pin_mode(&app, on_top);
}

#[tauri::command]
fn set_click_through(app: AppHandle, enabled: bool) {
    apply_click_through(&app, enabled);
}

/// 面板展开前把「多出来的那一段」告诉 Rust，落盘时扣掉；收起后传 0 还原。
/// 并排是宽度、上下展开是高度，所以两个方向都要登记。
/// 端上算出来的偏移是 CSS 像素，这里收物理像素，免得 DPI 变了算错。
#[tauri::command]
fn set_panel_reserve(app: AppHandle, w: u32, h: u32) {
    let tracker = app.state::<PositionTracker>();
    *tracker.reserve_w.lock().unwrap() = w;
    *tracker.reserve_h.lock().unwrap() = h;
}

// ---------- 托盘 ----------

fn toggle_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

// ---------- 托盘状态图标 ----------

const TRAY_ID: &str = "main-tray";
const TRAY_TOP_PNG: &[u8] = include_bytes!("../icons/tray-top.png");
const TRAY_DESKTOP_PNG: &[u8] = include_bytes!("../icons/tray-desktop.png");
const TRAY_THROUGH_PNG: &[u8] = include_bytes!("../icons/tray-through.png");

fn tray_image(through: bool, on_top: bool) -> Option<tauri::image::Image<'static>> {
    let bytes = if through {
        TRAY_THROUGH_PNG
    } else if on_top {
        TRAY_TOP_PNG
    } else {
        TRAY_DESKTOP_PNG
    };
    tauri::image::Image::from_bytes(bytes).ok()
}

fn tray_tooltip(through: bool, on_top: bool) -> &'static str {
    if through {
        "桌面时钟 · 鼠标穿透中（Ctrl+Alt+L 恢复）"
    } else if on_top {
        "桌面时钟 · 置顶"
    } else {
        "桌面时钟 · 贴桌面"
    }
}

/// 托盘图标是用户判断当前状态的唯一线索 —— 尤其开了穿透之后窗口点不动，
/// 只能靠托盘图标和 tooltip 知道发生了什么
fn sync_tray(app: &AppHandle) {
    let state = app.state::<WindowMode>();
    let through = *state.click_through.lock().unwrap();
    let on_top = *state.on_top.lock().unwrap();
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Some(icon) = tray_image(through, on_top) {
            if let Err(err) = tray.set_icon(Some(icon)) {
                eprintln!("[tray] 设置图标失败: {err}");
            }
        }
        if let Err(err) = tray.set_tooltip(Some(tray_tooltip(through, on_top))) {
            eprintln!("[tray] 设置提示失败: {err}");
        }
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "显示 / 隐藏", true, None::<&str>)?;
    let pin = MenuItem::with_id(app, "pin", "切换 置顶 / 贴桌面", true, None::<&str>)?;
    let through = MenuItem::with_id(app, "through", "切换 鼠标穿透", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "设置…", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&toggle, &pin, &through, &settings, &separator, &quit],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip(tray_tooltip(false, true))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_window(app),
            "pin" => {
                let next = !*app.state::<WindowMode>().on_top.lock().unwrap();
                apply_pin_mode(app, next);
            }
            "through" => {
                let next = !*app.state::<WindowMode>().click_through.lock().unwrap();
                apply_click_through(app, next);
            }
            "settings" => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let _ = app.emit("clock:open-settings", ());
            }
            "quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = tray_image(false, true) {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

// ---------- 右键菜单 ----------

/// 右键菜单用系统原生菜单弹在鼠标位置：不占窗口空间，也不会被透明窗口裁掉
fn build_context_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let settings = MenuItem::with_id(app, "ctx-settings", "设置…", true, None::<&str>)?;
    let pin = MenuItem::with_id(app, "ctx-pin", "切换 置顶 / 贴桌面", true, None::<&str>)?;
    let through = MenuItem::with_id(app, "ctx-through", "切换 鼠标穿透", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "ctx-hide", "隐藏到托盘", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "ctx-quit", "退出", true, None::<&str>)?;
    Menu::with_items(app, &[&settings, &pin, &through, &hide, &separator, &quit])
}

#[tauri::command]
fn show_context_menu(window: tauri::Window, app: AppHandle) -> Result<(), String> {
    let menu = build_context_menu(&app).map_err(|err| err.to_string())?;
    menu.popup(window).map_err(|err| err.to_string())
}

// ---------- 自动更新 ----------

const RELEASES_PAGE: &str = "https://github.com/18814439821/desktop-clock/releases/latest";

/// NSIS 安装目录里一定有 uninstall.exe，绿色版是单个 exe 没有。
/// 这个判断决定走哪条更新路径：安装版能静默覆盖，绿色版只能引导去下载页
/// （安装器会把绿色版装到 %LOCALAPPDATA%，变成两份并存，反复提示更新）。
#[tauri::command]
fn is_installed() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("uninstall.exe").exists()))
        .unwrap_or(false)
}

#[tauri::command]
fn open_release_page() -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(RELEASES_PAGE)
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

// ---------- 入口 ----------

fn pin_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT)
}

fn through_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyL)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 单实例必须最先注册：第二次启动只把已有窗口唤到前面，不再开一个时钟
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &pin_shortcut() {
                        let next = !*app.state::<WindowMode>().on_top.lock().unwrap();
                        apply_pin_mode(app, next);
                    } else if shortcut == &through_shortcut() {
                        let next = !*app.state::<WindowMode>().click_through.lock().unwrap();
                        apply_click_through(app, next);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // 更新由前端定时 check，这里只提供底层能力（下载 / 验签 / 调安装器）
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(WindowMode::new())
        .manage(PositionTracker::new())
        .invoke_handler(tauri::generate_handler![
            set_pin_mode,
            set_click_through,
            set_panel_reserve,
            show_context_menu,
            is_installed,
            open_release_page
        ])
        .on_menu_event(|app, event| match event.id().as_ref() {
            "ctx-settings" => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let _ = app.emit("clock:open-settings", ());
            }
            "ctx-pin" => {
                let next = !*app.state::<WindowMode>().on_top.lock().unwrap();
                apply_pin_mode(app, next);
            }
            "ctx-through" => {
                let next = !*app.state::<WindowMode>().click_through.lock().unwrap();
                apply_click_through(app, next);
            }
            "ctx-hide" => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                    let _ = window.hide();
                }
            }
            "ctx-quit" => app.exit(0),
            _ => {}
        })
        .setup(|app| {
            let handle = app.handle().clone();

            // 窗口在配置里是隐藏的，先恢复位置和尺寸再显示，避免启动时看到位置跳变
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                if let Some(saved) = restore_frame(&handle) {
                    // 先挪到目标显示器再改尺寸：跨屏那一下系统会按 DPI 重算一次窗口大小，
                    // 顺序反了这次重算会把刚设好的尺寸再缩一遍
                    let _ = window.set_position(Position::Physical(PhysicalPosition::new(
                        saved.x, saved.y,
                    )));
                    if let (Some(w), Some(h)) = (saved.w, saved.h) {
                        let _ = window.set_size(tauri::LogicalSize::new(w as f64, h as f64));
                    }
                }
            }

            build_tray(&handle)?;

            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            eprintln!(
                "[setup] register Ctrl+Alt+T: {:?}",
                handle.global_shortcut().register(pin_shortcut())
            );
            eprintln!(
                "[setup] register Ctrl+Alt+L: {:?}",
                handle.global_shortcut().register(through_shortcut())
            );

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                if let Some(frame) = snapshot_frame(window) {
                    queue_frame(window.app_handle(), frame);
                }
            }
            // 拖动/拉伸结束时往往没有额外事件，失焦时补存一次最终状态
            WindowEvent::Focused(false) => {
                if let Some(frame) = snapshot_frame(window) {
                    persist_frame(window.app_handle(), frame);
                }
            }
            // 关窗/退出时立刻落盘一次：500ms 的防抖意味着「拉完边框马上退出」
            // 会把这最后一次尺寸丢掉，而这正是用户测试时会做的动作
            WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                if let Some(frame) = snapshot_frame(window) {
                    persist_frame(window.app_handle(), frame);
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
