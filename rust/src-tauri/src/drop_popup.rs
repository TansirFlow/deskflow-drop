use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const POPUP_LABEL: &str = "drop-popup";
const POPUP_WIDTH: f64 = 320.0;
const POPUP_HEIGHT: f64 = 128.0;
const POLL_INTERVAL: Duration = Duration::from_millis(90);
const HIDE_DELAY: Duration = Duration::from_millis(1800);

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut shown = false;
        let mut hide_at: Option<Instant> = None;
        let mut detector = DragDetector::new();
        loop {
            tokio::time::sleep(POLL_INTERVAL).await;
            let active = detector.poll();
            if active {
                hide_at = None;
                if !shown {
                    if app.get_webview_window(POPUP_LABEL).is_some() {
                        shown = true;
                    } else {
                        match show_popup(&app) {
                            Ok(()) => shown = true,
                            Err(error) => eprintln!("[drop-popup] create failed: {error}"),
                        }
                    }
                }
            } else if shown {
                if app.get_webview_window(POPUP_LABEL).is_none() {
                    shown = false;
                    hide_at = None;
                    continue;
                }
                let deadline = *hide_at.get_or_insert_with(|| Instant::now() + HIDE_DELAY);
                if Instant::now() >= deadline {
                    close_popup(&app);
                    shown = false;
                    hide_at = None;
                }
            }
        }
    });
}

pub fn close_popup(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(POPUP_LABEL) {
        let _ = window.destroy();
    }
}

fn popup_position(app: &AppHandle) -> (f64, f64) {
    let monitor = app.primary_monitor().ok().flatten().or_else(|| {
        app.available_monitors()
            .ok()
            .and_then(|list| list.into_iter().next())
    });
    let Some(monitor) = monitor else {
        return (40.0, 40.0);
    };
    let scale = monitor.scale_factor();
    if scale <= 0.0 {
        return (40.0, 40.0);
    }
    let area = monitor.work_area();
    let position = area.position.to_logical::<f64>(scale);
    let size = area.size.to_logical::<f64>(scale);
    let margin = 12.0;
    let x = position.x + size.width - POPUP_WIDTH - margin;
    #[cfg(target_os = "macos")]
    let y = position.y + 8.0;
    #[cfg(not(target_os = "macos"))]
    let y = position.y + size.height - POPUP_HEIGHT - margin;
    (x.max(0.0), y.max(0.0))
}

fn show_popup(app: &AppHandle) -> Result<(), String> {
    let (x, y) = popup_position(app);
    let window = WebviewWindowBuilder::new(
        app,
        POPUP_LABEL,
        WebviewUrl::App("drop-popup.html".into()),
    )
    .title("DeskFlow Drop")
    .inner_size(POPUP_WIDTH, POPUP_HEIGHT)
    .position(x, y)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .closable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(true)
    .build()
    .map_err(|error| error.to_string())?;
    let _ = window.show();
    Ok(())
}

struct DragDetector {
    #[cfg(target_os = "macos")]
    idle_change: Option<isize>,
}

impl DragDetector {
    fn new() -> Self {
        Self {
            #[cfg(target_os = "macos")]
            idle_change: None,
        }
    }

    #[cfg(target_os = "macos")]
    fn poll(&mut self) -> bool {
        use objc2_app_kit::{NSEvent, NSPasteboard, NSPasteboardNameDrag};
        let pressed = (NSEvent::pressedMouseButtons() & 1) != 0;
        let name = unsafe { NSPasteboardNameDrag };
        let pasteboard = NSPasteboard::pasteboardWithName(name);
        let change = pasteboard.changeCount();
        if !pressed {
            self.idle_change = Some(change);
            return false;
        }
        let Some(idle_change) = self.idle_change else {
            self.idle_change = Some(change);
            return false;
        };
        if change == idle_change {
            return false;
        }
        let Some(types) = pasteboard.types() else {
            return false;
        };
        types.iter().any(|kind| is_file_drag_type(&kind.to_string()))
    }

    #[cfg(target_os = "windows")]
    fn poll(&mut self) -> bool {
        windows_drag_active()
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    fn poll(&mut self) -> bool {
        false
    }
}

fn is_file_drag_type(name: &str) -> bool {
    matches!(
        name,
        "public.file-url"
            | "NSFilenamesPboardType"
            | "com.apple.pasteboard.promised-file-url"
            | "com.apple.pasteboard.promised-file-content-type"
            | "NSFilesPromisePboardType"
    )
}

#[cfg(target_os = "windows")]
fn windows_drag_active() -> bool {
    use windows::core::{w, PCWSTR};
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, IsWindowVisible};
    unsafe {
        match FindWindowW(w!("SysDragImage"), PCWSTR::null()) {
            Ok(window) => IsWindowVisible(window).as_bool(),
            Err(_) => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_file_drag_type;

    #[test]
    fn recognizes_file_drag_types_only() {
        assert!(is_file_drag_type("public.file-url"));
        assert!(is_file_drag_type("NSFilenamesPboardType"));
        assert!(!is_file_drag_type("public.utf8-plain-text"));
        assert!(!is_file_drag_type("public.html"));
    }
}
