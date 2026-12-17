mod buffer;
mod clipboard;
mod config;
mod controller;
mod explorer;
mod fonts;
mod notifier;
mod protocol;
mod runners;
mod session;
mod shells;

use std::path::PathBuf;
use std::sync::OnceLock;

use controller::DesktopController;
use explorer::expand_tilde_path;
use protocol::WebviewToExtMessage;
use tauri::{Manager, RunEvent};

struct AppState {
    controller: OnceLock<DesktopController>,
    initial_cwd: Option<String>,
}

fn normalize_cli_cwd_candidate(raw: &str) -> Option<String> {
    // Handle Windows Explorer `"%V"` drive-root expansion (e.g. `E:"` -> `E:\`).
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        return None;
    }

    let expanded = expand_tilde_path(trimmed);
    let normalized = if expanded.len() == 2
        && expanded.as_bytes()[0].is_ascii_alphabetic()
        && expanded.as_bytes()[1] == b':'
    {
        format!("{}\\", expanded)
    } else {
        expanded
    };

    let p = PathBuf::from(&normalized);
    if p.is_dir() {
        Some(normalized)
    } else if p.is_file() {
        p.parent()
            .filter(|parent| parent.is_dir())
            .map(|parent| parent.to_string_lossy().into_owned())
    } else {
        None
    }
}

pub fn parse_initial_cwd_from_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut iter = args.into_iter().skip(1);
    while let Some(arg_raw) = iter.next() {
        let arg = arg_raw.as_ref().trim();
        if arg == "--cwd" || arg == "-d" {
            if let Some(val) = iter.next() {
                if let Some(resolved) = normalize_cli_cwd_candidate(val.as_ref()) {
                    return Some(resolved);
                }
            }
            continue;
        }
        if let Some(val) = arg.strip_prefix("--cwd=") {
            if let Some(resolved) = normalize_cli_cwd_candidate(val) {
                return Some(resolved);
            }
            continue;
        }
        if !arg.starts_with('-') {
            if let Some(resolved) = normalize_cli_cwd_candidate(arg) {
                return Some(resolved);
            }
        }
    }
    None
}

#[tauri::command]
async fn terminal_message(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    msg: WebviewToExtMessage,
) -> Result<(), String> {
    let initial_cwd = state.initial_cwd.clone();
    let ctrl = state
        .controller
        .get_or_init(|| DesktopController::new(app.clone(), initial_cwd));
    ctrl.handle_message(msg);
    Ok(())
}

#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    clipboard::read_text()
}

#[tauri::command]
fn write_clipboard_text(text: String) -> Result<(), String> {
    clipboard::write_text(&text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_cwd = parse_initial_cwd_from_args(std::env::args());

    let app = tauri::Builder::default()
        .manage(AppState {
            controller: OnceLock::new(),
            initial_cwd,
        })
        .invoke_handler(tauri::generate_handler![
            terminal_message,
            read_clipboard_text,
            write_clipboard_text
        ])
        .build(tauri::generate_context!())
        .expect("error while building FlowTerm desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            if let Some(ctrl) = state.controller.get() {
                ctrl.shutdown();
            }
            notifier::shutdown();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cli_cwd_flag_positional_and_explorer_drive_root_quirk() {
        let temp_dir = std::env::temp_dir();
        let temp_str = temp_dir.to_string_lossy().into_owned();

        assert_eq!(
            parse_initial_cwd_from_args(["rtl-terminal.exe", "--cwd", &temp_str]),
            Some(temp_str.clone())
        );
        assert_eq!(
            parse_initial_cwd_from_args(["rtl-terminal.exe", &format!("--cwd={}", temp_str)]),
            Some(temp_str.clone())
        );
        assert_eq!(
            parse_initial_cwd_from_args(["rtl-terminal.exe", &temp_str]),
            Some(temp_str.clone())
        );

        let temp_file = temp_dir.join("rtl_terminal_cli_cwd_test.tmp");
        std::fs::write(&temp_file, b"ok").unwrap();
        let resolved = parse_initial_cwd_from_args([
            "rtl-terminal.exe",
            "--cwd",
            &temp_file.to_string_lossy(),
        ]);
        let _ = std::fs::remove_file(&temp_file);
        assert_eq!(
            resolved.as_deref().map(|p| std::path::Path::new(p) == temp_dir.as_path()),
            Some(true)
        );

        #[cfg(windows)]
        {
            if let Ok(sys_drive) = std::env::var("SystemDrive") {
                let quirk = format!("{}\"", sys_drive);
                let parsed = parse_initial_cwd_from_args(["rtl-terminal.exe", "--cwd", &quirk]);
                assert_eq!(parsed, Some(format!("{}\\", sys_drive)));
            }
        }
    }
}
