mod buffer;
mod config;
mod controller;
mod explorer;
mod fonts;
mod protocol;
mod runners;
mod session;
mod shells;

use std::sync::OnceLock;

use controller::DesktopController;
use protocol::WebviewToExtMessage;
use tauri::{Manager, RunEvent};

struct AppState {
    controller: OnceLock<DesktopController>,
}

#[tauri::command]
async fn terminal_message(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    msg: WebviewToExtMessage,
) -> Result<(), String> {
    let ctrl = state
        .controller
        .get_or_init(|| DesktopController::new(app.clone()));
    ctrl.handle_message(msg);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(AppState {
            controller: OnceLock::new(),
        })
        .invoke_handler(tauri::generate_handler![terminal_message])
        .build(tauri::generate_context!())
        .expect("error while building RTL Terminal desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            if let Some(ctrl) = state.controller.get() {
                ctrl.shutdown();
            }
        }
    });
}
