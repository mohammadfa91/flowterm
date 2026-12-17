use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Emitter, Manager};

use crate::config::{apply_setting_update, config_file_path, load_settings};
use crate::explorer::{
    expand_tilde_path, format_shell_cd_command, list_directory, open_external_url,
    open_file_in_desktop, reveal_in_os,
};
use crate::fonts::get_installed_fonts;
use crate::notifier::{format_duration_short, show_toast};
use crate::protocol::{
    ExtToWebviewMessage, ShellProfileId, TerminalSettings, ToastLevel, WebviewToExtMessage,
};
use crate::runners::RunnerManager;
use crate::session::{SessionOptions, TerminalSession};
use crate::shells::discover_shell_profiles;

pub struct DesktopController {
    app: AppHandle,
    initial_cwd: Option<String>,
    settings: Arc<Mutex<TerminalSettings>>,
    window_focused: Arc<AtomicBool>,
    shutdown_flag: Arc<AtomicBool>,
    sessions: Mutex<HashMap<String, Arc<TerminalSession>>>,
    session_order: Mutex<Vec<String>>,
    active_session_id: Arc<Mutex<Option<String>>>,
    next_session_num: Mutex<u64>,
    runner_manager: RunnerManager,
}

impl DesktopController {
    pub fn new(app: AppHandle, initial_cwd: Option<String>) -> Self {
        let settings = Arc::new(Mutex::new(load_settings()));
        let window_focused = Arc::new(AtomicBool::new(true));
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        let emit_app = app.clone();
        let runner_settings = Arc::clone(&settings);
        let runner_focus = Arc::clone(&window_focused);
        let runner_manager = RunnerManager::new(Arc::new(move |msg| {
            if let ExtToWebviewMessage::ToastNotification {
                level,
                ref title,
                ref body,
                ..
            } = msg
            {
                let enabled = runner_settings
                    .lock()
                    .map(|g| g.toast_on_runner_events)
                    .unwrap_or(true);
                if !enabled {
                    return;
                }
                let focused = emit_app
                    .get_webview_window("main")
                    .and_then(|w| w.is_focused().ok())
                    .unwrap_or_else(|| runner_focus.load(Ordering::SeqCst));
                if !focused {
                    show_toast(level, title, body);
                }
            }
            let _ = emit_app.emit("terminal-event", &msg);
        }));

        // Watch shared ~/.flowterm/config.json for changes made in VS Code.
        let watch_app = app.clone();
        let watch_settings = Arc::clone(&settings);
        let watch_shutdown = Arc::clone(&shutdown_flag);
        thread::spawn(move || {
            let Some(cfg_path) = config_file_path() else {
                return;
            };
            let mut last_mtime: Option<SystemTime> = fs::metadata(&cfg_path)
                .and_then(|m| m.modified())
                .ok();
            let mut last_raw = fs::read_to_string(&cfg_path).unwrap_or_default();
            while !watch_shutdown.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(1200));
                if watch_shutdown.load(Ordering::SeqCst) {
                    break;
                }
                let cur_mtime = fs::metadata(&cfg_path)
                    .and_then(|m| m.modified())
                    .ok();
                if cur_mtime.is_some() && cur_mtime != last_mtime {
                    last_mtime = cur_mtime;
                    if let Ok(raw) = fs::read_to_string(&cfg_path) {
                        if raw != last_raw {
                            last_raw = raw.clone();
                            if let Ok(parsed) = serde_json::from_str::<TerminalSettings>(&raw) {
                                if let Ok(mut guard) = watch_settings.lock() {
                                    *guard = parsed.clone();
                                }
                                let _ = watch_app.emit(
                                    "terminal-event",
                                    &ExtToWebviewMessage::SettingsUpdated { settings: parsed },
                                );
                            }
                        }
                    }
                }
            }
        });

        Self {
            app,
            initial_cwd,
            settings,
            window_focused,
            shutdown_flag,
            sessions: Mutex::new(HashMap::new()),
            session_order: Mutex::new(Vec::new()),
            active_session_id: Arc::new(Mutex::new(None)),
            next_session_num: Mutex::new(1),
            runner_manager,
        }
    }

    fn emit(&self, msg: &ExtToWebviewMessage) {
        let _ = self.app.emit("terminal-event", msg);
    }

    fn update_window_title(&self, title: &str) {
        if let Some(win) = self.app.get_webview_window("main") {
            let full = if title.trim().is_empty() {
                "FlowTerm".to_string()
            } else {
                format!("{} — FlowTerm", title)
            };
            let _ = win.set_title(&full);
        }
    }

    fn session_event_callback(&self) -> Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync> {
        let app_for_cb = self.app.clone();
        let active_ref = Arc::clone(&self.active_session_id);
        let settings_ref = Arc::clone(&self.settings);
        let focus_ref = Arc::clone(&self.window_focused);
        Arc::new(move |msg| {
            match msg {
                ExtToWebviewMessage::SessionTitleChanged {
                    ref session_id,
                    ref title,
                    ..
                } => {
                    let is_active = active_ref
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .as_deref()
                        == Some(session_id.as_str());
                    if is_active {
                        if let Some(win) = app_for_cb.get_webview_window("main") {
                            let _ = win.set_title(&format!("{} — FlowTerm", title));
                        }
                    }
                }
                ExtToWebviewMessage::CommandCompleted {
                    ref session_id,
                    ref command,
                    duration_ms,
                    ..
                } => {
                    let threshold_sec = settings_ref
                        .lock()
                        .map(|g| g.toast_on_long_command_sec)
                        .unwrap_or(10);
                    if threshold_sec > 0 && duration_ms >= threshold_sec * 1000 {
                        let toast_title = format!("Command Finished ({})", format_duration_short(duration_ms));
                        let toast_body = format!("`{}` completed in FlowTerm", command);
                        let focused = app_for_cb
                            .get_webview_window("main")
                            .and_then(|w| w.is_focused().ok())
                            .unwrap_or_else(|| focus_ref.load(Ordering::SeqCst));
                        if !focused {
                            show_toast(ToastLevel::Success, &toast_title, &toast_body);
                        }
                        let _ = app_for_cb.emit(
                            "terminal-event",
                            &ExtToWebviewMessage::ToastNotification {
                                level: ToastLevel::Success,
                                title: toast_title,
                                body: toast_body,
                                url: None,
                                session_id: Some(session_id.clone()),
                            },
                        );
                    }
                }
                _ => {}
            }
            let _ = app_for_cb.emit("terminal-event", &msg);
        })
    }

    fn default_cwd(&self) -> String {
        if let Some(ref cwd) = self.initial_cwd {
            if Path::new(cwd).is_dir() {
                return cwd.clone();
            }
        }
        dirs::home_dir()
            .or_else(|| std::env::current_dir().ok())
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| ".".to_string())
    }

    fn create_session(&self, profile_id: Option<ShellProfileId>, cwd: Option<String>) {
        let settings = self.settings.lock().expect("settings lock").clone();
        let id = {
            let mut n = self.next_session_num.lock().expect("session num lock");
            let val = *n;
            *n += 1;
            format!("session-{}", val)
        };
        let target_cwd = cwd.unwrap_or_else(|| self.default_cwd());
        let cb = self.session_event_callback();

        match TerminalSession::spawn(
            id.clone(),
            profile_id.unwrap_or(settings.default_shell),
            &settings,
            target_cwd,
            100,
            30,
            SessionOptions {
                initial_command: None,
                custom_title: None,
                runner_command: None,
            },
            cb,
        ) {
            Ok(sess) => {
                let sess = Arc::new(sess);
                let snap = sess.get_snapshot();
                let tab_title = sess.title();
                self.sessions
                    .lock()
                    .expect("sessions lock")
                    .insert(id.clone(), sess);
                self.session_order
                    .lock()
                    .expect("order lock")
                    .push(id.clone());
                *self.active_session_id.lock().expect("active lock") = Some(id);
                self.update_window_title(&tab_title);
                self.broadcast_sessions();
                self.emit(&ExtToWebviewMessage::Snapshot { snapshot: snap });
            }
            Err(err) => {
                eprintln!("Failed to create desktop PTY session: {}", err);
            }
        }
    }

    fn close_session(&self, session_id: &str) {
        let removed = self
            .sessions
            .lock()
            .expect("sessions lock")
            .remove(session_id);
        if let Some(sess) = removed {
            sess.kill();
        }

        let next_active = {
            let mut order = self.session_order.lock().expect("order lock");
            order.retain(|id| id != session_id);
            let mut active = self.active_session_id.lock().expect("active lock");
            if active.as_deref() == Some(session_id) {
                *active = order.last().cloned();
            }
            active.clone()
        };

        self.broadcast_sessions();
        if let Some(next_id) = next_active {
            if let Some(next_sess) = self
                .sessions
                .lock()
                .expect("sessions lock")
                .get(&next_id)
                .cloned()
            {
                self.update_window_title(&next_sess.title());
                self.emit(&ExtToWebviewMessage::Snapshot {
                    snapshot: next_sess.get_snapshot(),
                });
            }
        } else {
            self.update_window_title("");
        }
    }

    fn restart_session(&self, session_id: &str) {
        let old = self
            .sessions
            .lock()
            .expect("sessions lock")
            .remove(session_id);
        let Some(old_sess) = old else {
            return;
        };
        let profile = old_sess.profile_id;
        let cwd = old_sess.current_cwd();
        old_sess.kill();

        let settings = self.settings.lock().expect("settings lock").clone();
        let new_id = {
            let mut n = self.next_session_num.lock().expect("session num lock");
            let val = *n;
            *n += 1;
            format!("session-{}", val)
        };
        let cb = self.session_event_callback();

        if let Ok(new_sess) = TerminalSession::spawn(
            new_id.clone(),
            profile,
            &settings,
            cwd,
            100,
            30,
            SessionOptions {
                initial_command: None,
                custom_title: None,
                runner_command: None,
            },
            cb,
        ) {
            let new_sess = Arc::new(new_sess);
            let snap = new_sess.get_snapshot();
            let new_title = new_sess.title();
            self.sessions
                .lock()
                .expect("sessions lock")
                .insert(new_id.clone(), new_sess);
            {
                let mut order = self.session_order.lock().expect("order lock");
                if let Some(pos) = order.iter().position(|x| x == session_id) {
                    order[pos] = new_id.clone();
                } else {
                    order.push(new_id.clone());
                }
            }
            {
                let mut active = self.active_session_id.lock().expect("active lock");
                if active.as_deref() == Some(session_id) {
                    *active = Some(new_id);
                    self.update_window_title(&new_title);
                }
            }
            self.broadcast_sessions();
            self.emit(&ExtToWebviewMessage::Snapshot { snapshot: snap });
        }
    }

    fn broadcast_sessions(&self) {
        let order = self.session_order.lock().expect("order lock").clone();
        let sessions_map = self.sessions.lock().expect("sessions lock");
        let metas = order
            .iter()
            .filter_map(|id| sessions_map.get(id).map(|s| s.get_meta()))
            .collect();
        let active_session_id = self.active_session_id.lock().expect("active lock").clone();
        self.emit(&ExtToWebviewMessage::SessionsChanged {
            sessions: metas,
            active_session_id,
        });
    }

    pub fn handle_message(&self, msg: WebviewToExtMessage) {
        match msg {
            WebviewToExtMessage::Ready => {
                let need_initial = self.sessions.lock().expect("sessions lock").is_empty();
                if need_initial {
                    self.create_session(None, None);
                }
                let settings = self.settings.lock().expect("settings lock").clone();
                let profiles = discover_shell_profiles();
                let order = self.session_order.lock().expect("order lock").clone();
                let metas = {
                    let map = self.sessions.lock().expect("sessions lock");
                    order
                        .iter()
                        .filter_map(|id| map.get(id).map(|s| s.get_meta()))
                        .collect()
                };
                let active_id = self.active_session_id.lock().expect("active lock").clone();

                self.emit(&ExtToWebviewMessage::Init {
                    settings,
                    profiles,
                    sessions: metas,
                    active_session_id: active_id.clone(),
                });

                if let Some(ref aid) = active_id {
                    if let Some(sess) = self.sessions.lock().expect("sessions lock").get(aid).cloned()
                    {
                        self.update_window_title(&sess.title());
                        self.emit(&ExtToWebviewMessage::Snapshot {
                            snapshot: sess.get_snapshot(),
                        });
                    }
                }

                self.emit(&ExtToWebviewMessage::RunnersState {
                    runners: self.runner_manager.get_states(),
                });

                let app_for_fonts = self.app.clone();
                thread::spawn(move || {
                    let fonts = get_installed_fonts();
                    let _ = app_for_fonts.emit(
                        "terminal-event",
                        &ExtToWebviewMessage::InstalledFonts { fonts },
                    );
                });
            }
            WebviewToExtMessage::CreateSession { profile_id } => {
                self.create_session(profile_id, None);
            }
            WebviewToExtMessage::CloseSession { session_id } => {
                self.close_session(&session_id);
            }
            WebviewToExtMessage::SwitchSession { session_id } => {
                let target = self
                    .sessions
                    .lock()
                    .expect("sessions lock")
                    .get(&session_id)
                    .cloned();
                if let Some(sess) = target {
                    *self.active_session_id.lock().expect("active lock") = Some(session_id);
                    self.update_window_title(&sess.title());
                    self.broadcast_sessions();
                    self.emit(&ExtToWebviewMessage::Snapshot {
                        snapshot: sess.get_snapshot(),
                    });
                }
            }
            WebviewToExtMessage::Input { session_id, data } => {
                if let Some(sess) = self
                    .sessions
                    .lock()
                    .expect("sessions lock")
                    .get(&session_id)
                    .cloned()
                {
                    sess.write_input(&data);
                }
            }
            WebviewToExtMessage::Resize {
                session_id,
                cols,
                rows,
            } => {
                if let Some(sess) = self
                    .sessions
                    .lock()
                    .expect("sessions lock")
                    .get(&session_id)
                    .cloned()
                {
                    sess.resize(cols, rows);
                }
            }
            WebviewToExtMessage::Clear { session_id } => {
                if let Some(sess) = self
                    .sessions
                    .lock()
                    .expect("sessions lock")
                    .get(&session_id)
                    .cloned()
                {
                    sess.clear();
                    self.emit(&ExtToWebviewMessage::Snapshot {
                        snapshot: sess.get_snapshot(),
                    });
                }
            }
            WebviewToExtMessage::OpenFile { path, line, column } => {
                let expanded_path = expand_tilde_path(&path);
                let p = Path::new(&expanded_path);
                let resolved = if p.is_absolute() {
                    p.to_path_buf()
                } else {
                    let cwd = self
                        .active_session_id
                        .lock()
                        .expect("active lock")
                        .as_ref()
                        .and_then(|aid| {
                            self.sessions
                                .lock()
                                .expect("sessions lock")
                                .get(aid)
                                .map(|s| s.current_cwd())
                        })
                        .unwrap_or_else(|| self.default_cwd());
                    Path::new(&cwd).join(p)
                };
                if resolved.is_dir() {
                    let listing = list_directory(&resolved.to_string_lossy());
                    self.emit(&ExtToWebviewMessage::ExplorerListing { listing });
                } else if resolved.exists() {
                    open_file_in_desktop(&resolved.to_string_lossy(), line, column);
                }
            }
            WebviewToExtMessage::OpenExternal { url } => {
                open_external_url(&url);
            }
            WebviewToExtMessage::UpdateSetting { key, value } => {
                let updated = {
                    let mut guard = self.settings.lock().expect("settings lock");
                    apply_setting_update(&mut guard, &key, value);
                    guard.clone()
                };
                self.emit(&ExtToWebviewMessage::SettingsUpdated { settings: updated });
            }
            WebviewToExtMessage::SetFocusContext { focused } => {
                self.window_focused.store(focused, Ordering::SeqCst);
            }
            WebviewToExtMessage::OpenInEditor => {
                self.create_session(None, None);
            }
            WebviewToExtMessage::MoveSessionSurface { .. }
            | WebviewToExtMessage::CopyToClipboard { .. } => {}
            WebviewToExtMessage::RestartSession { session_id } => {
                self.restart_session(&session_id);
            }
            WebviewToExtMessage::BrowseDirectory { path } => {
                let target = path.unwrap_or_else(|| {
                    self.active_session_id
                        .lock()
                        .expect("active lock")
                        .as_ref()
                        .and_then(|aid| {
                            self.sessions
                                .lock()
                                .expect("sessions lock")
                                .get(aid)
                                .map(|s| s.current_cwd())
                        })
                        .unwrap_or_else(|| self.default_cwd())
                });
                let listing = list_directory(&target);
                self.emit(&ExtToWebviewMessage::ExplorerListing { listing });
            }
            WebviewToExtMessage::OpenTerminalInDir { path } => {
                let expanded = expand_tilde_path(&path);
                self.create_session(None, Some(expanded));
            }
            WebviewToExtMessage::CdToDirectory { session_id, path } => {
                let expanded = expand_tilde_path(&path);
                let sess_opt = self
                    .sessions
                    .lock()
                    .expect("sessions lock")
                    .get(&session_id)
                    .cloned();
                if let Some(sess) = sess_opt {
                    let cmd = format_shell_cd_command(&expanded, sess.profile_id);
                    sess.write_input(&cmd);
                    sess.set_cwd(&expanded);
                }
            }
            WebviewToExtMessage::RevealInOs { path } => {
                reveal_in_os(&path);
            }
            WebviewToExtMessage::RunnerStart { button } => {
                let settings = self.settings.lock().expect("settings lock").clone();
                let cwd = self.default_cwd();
                if let Ok((runner_id, snapshot)) =
                    self.runner_manager.start_or_focus(&button, &cwd, &settings)
                {
                    self.emit(&ExtToWebviewMessage::RunnerSnapshot {
                        runner_id: runner_id.clone(),
                        snapshot,
                    });
                    self.emit(&ExtToWebviewMessage::OpenRunnerModal { runner_id });
                }
            }
            WebviewToExtMessage::RunnerStop { runner_id, force } => {
                self.runner_manager.stop(&runner_id, force.unwrap_or(false));
            }
            WebviewToExtMessage::RunnerRestart { button } => {
                let settings = self.settings.lock().expect("settings lock").clone();
                let cwd = self.default_cwd();
                if let Ok((runner_id, snapshot)) =
                    self.runner_manager.restart(&button, &cwd, &settings)
                {
                    self.emit(&ExtToWebviewMessage::RunnerSnapshot {
                        runner_id,
                        snapshot,
                    });
                }
            }
            WebviewToExtMessage::RunnerInput { runner_id, data } => {
                self.runner_manager.write_input(&runner_id, &data);
            }
            WebviewToExtMessage::RunnerClear { runner_id } => {
                self.runner_manager.clear(&runner_id);
            }
            WebviewToExtMessage::RunnerFocus { runner_id } => {
                if let Some(snapshot) = self.runner_manager.get_snapshot(&runner_id) {
                    self.emit(&ExtToWebviewMessage::RunnerSnapshot {
                        runner_id: runner_id.clone(),
                        snapshot,
                    });
                }
                self.emit(&ExtToWebviewMessage::OpenRunnerModal { runner_id });
            }
        }
    }

    pub fn shutdown(&self) {
        self.shutdown_flag.store(true, Ordering::SeqCst);
        self.runner_manager.kill_all();
        let mut map = self.sessions.lock().expect("sessions lock");
        for (_, sess) in map.drain() {
            sess.kill();
        }
    }
}
