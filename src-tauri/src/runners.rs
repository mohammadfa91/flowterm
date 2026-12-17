use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::explorer::expand_tilde_path;
use crate::notifier::format_duration_short;
use crate::protocol::{
    CustomCommandButton, ExtToWebviewMessage, RunnerStateSummary, RunnerStatus, TerminalSettings,
    TerminalSnapshot, ToastLevel,
};
use crate::session::{SessionOptions, TerminalSession};

struct RunnerRecord {
    summary: RunnerStateSummary,
    session: Option<Arc<TerminalSession>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn detect_local_url(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    for needle in ["http://localhost:", "https://localhost:", "http://127.0.0.1:", "https://127.0.0.1:", "http://0.0.0.0:"] {
        if let Some(pos) = lower.find(needle) {
            let slice = &text[pos..];
            let end = slice
                .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')'))
                .unwrap_or(slice.len());
            return Some(slice[..end].to_string());
        }
    }
    None
}

pub struct RunnerManager {
    runners: Arc<Mutex<HashMap<String, RunnerRecord>>>,
    next_pty_num: Mutex<u64>,
    emit: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync>,
}

impl RunnerManager {
    pub fn new(emit: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync>) -> Self {
        Self {
            runners: Arc::new(Mutex::new(HashMap::new())),
            next_pty_num: Mutex::new(1),
            emit,
        }
    }

    pub fn start_or_focus(
        &self,
        button: &CustomCommandButton,
        fallback_cwd: &str,
        settings: &TerminalSettings,
    ) -> Result<(String, TerminalSnapshot), String> {
        let runner_id = button
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| button.label.trim())
            .to_string();

        {
            let map = self.runners.lock().expect("runners lock");
            if let Some(existing) = map.get(&runner_id) {
                if let Some(ref session) = existing.session {
                    if matches!(
                        existing.summary.status,
                        RunnerStatus::Running | RunnerStatus::Stopping
                    ) {
                        return Ok((runner_id, session.get_snapshot()));
                    }
                }
            }
        }

        let num = {
            let mut g = self.next_pty_num.lock().expect("pty num lock");
            let v = *g;
            *g += 1;
            v
        };
        let session_id = format!("runner-{}", num);
        let cwd = button
            .cwd
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(expand_tilde_path)
            .unwrap_or_else(|| fallback_cwd.to_string());
        let color = button
            .color
            .clone()
            .unwrap_or_else(|| "#1d4ed8".to_string());

        let runners_ref = Arc::clone(&self.runners);
        let emit_ref = Arc::clone(&self.emit);
        let rid_for_cb = runner_id.clone();

        let callback: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync> = Arc::new(move |msg| {
            match msg {
                ExtToWebviewMessage::CommittedAppend {
                    lines,
                    viewport_lines,
                    cursor_x,
                    cursor_y,
                    cursor_visible,
                    bracketed_paste_mode,
                    is_alternate_screen,
                    cols,
                    rows,
                    ..
                } => {
                    let mut found_url = None;
                    for l in lines.iter().chain(viewport_lines.iter()) {
                        if let Some(u) = detect_local_url(&l.text) {
                            found_url = Some(u);
                            break;
                        }
                    }
                    if let Some(url) = found_url {
                        let states_opt = {
                            let mut map = runners_ref.lock().expect("runners lock");
                            if let Some(rec) = map.get_mut(&rid_for_cb) {
                                if rec.summary.detected_url.is_none() {
                                    rec.summary.detected_url = Some(url.clone());
                                    Some((
                                        rec.summary.label.clone(),
                                        map.iter()
                                            .map(|(k, v)| (k.clone(), v.summary.clone()))
                                            .collect(),
                                    ))
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        };
                        if let Some((label, runners)) = states_opt {
                            emit_ref(ExtToWebviewMessage::RunnersState { runners });
                            emit_ref(ExtToWebviewMessage::ToastNotification {
                                level: ToastLevel::Success,
                                title: format!("Runner Ready: {}", label),
                                body: format!("Listening on {}", url),
                                url: Some(url),
                                session_id: None,
                            });
                        }
                    }
                    emit_ref(ExtToWebviewMessage::RunnerCommittedAppend {
                        runner_id: rid_for_cb.clone(),
                        lines,
                        viewport_lines,
                        cursor_x,
                        cursor_y,
                        cursor_visible,
                        bracketed_paste_mode,
                        is_alternate_screen,
                        cols,
                        rows,
                    });
                }
                ExtToWebviewMessage::ViewportUpdate {
                    viewport_lines,
                    cursor_x,
                    cursor_y,
                    cursor_visible,
                    bracketed_paste_mode,
                    is_alternate_screen,
                    cols,
                    rows,
                    ..
                } => {
                    let mut found_url = None;
                    for l in &viewport_lines {
                        if let Some(u) = detect_local_url(&l.text) {
                            found_url = Some(u);
                            break;
                        }
                    }
                    if let Some(url) = found_url {
                        let states_opt = {
                            let mut map = runners_ref.lock().expect("runners lock");
                            if let Some(rec) = map.get_mut(&rid_for_cb) {
                                if rec.summary.detected_url.is_none() {
                                    rec.summary.detected_url = Some(url.clone());
                                    Some((
                                        rec.summary.label.clone(),
                                        map.iter()
                                            .map(|(k, v)| (k.clone(), v.summary.clone()))
                                            .collect(),
                                    ))
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        };
                        if let Some((label, runners)) = states_opt {
                            emit_ref(ExtToWebviewMessage::RunnersState { runners });
                            emit_ref(ExtToWebviewMessage::ToastNotification {
                                level: ToastLevel::Success,
                                title: format!("Runner Ready: {}", label),
                                body: format!("Listening on {}", url),
                                url: Some(url),
                                session_id: None,
                            });
                        }
                    }
                    emit_ref(ExtToWebviewMessage::RunnerViewportUpdate {
                        runner_id: rid_for_cb.clone(),
                        viewport_lines,
                        cursor_x,
                        cursor_y,
                        cursor_visible,
                        bracketed_paste_mode,
                        is_alternate_screen,
                        cols,
                        rows,
                    });
                }
                ExtToWebviewMessage::ClearView { .. } => {
                    emit_ref(ExtToWebviewMessage::RunnerClearView {
                        runner_id: rid_for_cb.clone(),
                    });
                }
                ExtToWebviewMessage::SessionExited { exit_code, .. } => {
                    let (runners, toast_info) = {
                        let mut map = runners_ref.lock().expect("runners lock");
                        let mut toast = None;
                        if let Some(rec) = map.get_mut(&rid_for_cb) {
                            let elapsed_ms = rec
                                .summary
                                .started_at
                                .map(|s| now_ms().saturating_sub(s))
                                .unwrap_or(0);
                            let was_stopping = rec.summary.status == RunnerStatus::Stopping;
                            rec.summary.status = RunnerStatus::Exited;
                            rec.summary.exit_code = Some(exit_code);
                            if !was_stopping && (exit_code != 0 || elapsed_ms >= 5000) {
                                let level = if exit_code == 0 {
                                    ToastLevel::Info
                                } else {
                                    ToastLevel::Error
                                };
                                toast = Some((
                                    level,
                                    if exit_code == 0 {
                                        format!("Runner Exited: {}", rec.summary.label)
                                    } else {
                                        format!(
                                            "Runner Failed ({}): {}",
                                            exit_code, rec.summary.label
                                        )
                                    },
                                    format!(
                                        "{} ended after {}",
                                        rec.summary.command,
                                        format_duration_short(elapsed_ms)
                                    ),
                                ));
                            }
                        }
                        let list = map
                            .iter()
                            .map(|(k, v)| (k.clone(), v.summary.clone()))
                            .collect();
                        (list, toast)
                    };
                    emit_ref(ExtToWebviewMessage::RunnersState { runners });
                    if let Some((level, title, body)) = toast_info {
                        emit_ref(ExtToWebviewMessage::ToastNotification {
                            level,
                            title,
                            body,
                            url: None,
                            session_id: None,
                        });
                    }
                }
                _ => {}
            }
        });

        let session = Arc::new(TerminalSession::spawn(
            session_id,
            settings.default_shell,
            settings,
            cwd.clone(),
            100,
            28,
            SessionOptions {
                initial_command: None,
                custom_title: Some(button.label.clone()),
                runner_command: Some(button.command.clone()),
            },
            callback,
        )?);

        let snapshot = session.get_snapshot();
        let runners = {
            let mut map = self.runners.lock().expect("runners lock");
            if let Some(old) = map.remove(&runner_id) {
                if let Some(old_sess) = old.session {
                    old_sess.kill();
                }
            }
            map.insert(
                runner_id.clone(),
                RunnerRecord {
                    summary: RunnerStateSummary {
                        runner_id: runner_id.clone(),
                        label: button.label.clone(),
                        command: button.command.clone(),
                        color,
                        cwd,
                        status: RunnerStatus::Running,
                        started_at: Some(now_ms()),
                        exit_code: None,
                        detected_url: None,
                    },
                    session: Some(session),
                },
            );
            map.iter()
                .map(|(k, v)| (k.clone(), v.summary.clone()))
                .collect()
        };

        (self.emit)(ExtToWebviewMessage::RunnersState { runners });
        Ok((runner_id, snapshot))
    }

    pub fn stop(&self, runner_id: &str, force: bool) {
        let mut kill_session: Option<Arc<TerminalSession>> = None;
        let mut send_ctrl_c: Option<Arc<TerminalSession>> = None;
        let runners = {
            let mut map = self.runners.lock().expect("runners lock");
            let Some(rec) = map.get_mut(runner_id) else {
                return;
            };
            if !force && rec.summary.status == RunnerStatus::Running {
                rec.summary.status = RunnerStatus::Stopping;
                send_ctrl_c = rec.session.clone();
            } else if matches!(
                rec.summary.status,
                RunnerStatus::Running | RunnerStatus::Stopping
            ) {
                kill_session = rec.session.take();
                rec.summary.status = RunnerStatus::Exited;
                if rec.summary.exit_code.is_none() {
                    rec.summary.exit_code = Some(130);
                }
            }
            map.iter()
                .map(|(k, v)| (k.clone(), v.summary.clone()))
                .collect()
        };

        if let Some(sess) = send_ctrl_c {
            sess.write_input("\x03");
        }
        if let Some(sess) = kill_session {
            sess.kill();
        }
        (self.emit)(ExtToWebviewMessage::RunnersState { runners });
    }

    pub fn restart(
        &self,
        button: &CustomCommandButton,
        fallback_cwd: &str,
        settings: &TerminalSettings,
    ) -> Result<(String, TerminalSnapshot), String> {
        let runner_id = button
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| button.label.trim())
            .to_string();
        if let Some(old) = self
            .runners
            .lock()
            .expect("runners lock")
            .remove(&runner_id)
        {
            if let Some(sess) = old.session {
                sess.kill();
            }
        }
        self.start_or_focus(button, fallback_cwd, settings)
    }

    pub fn write_input(&self, runner_id: &str, data: &str) {
        let session = {
            let map = self.runners.lock().expect("runners lock");
            map.get(runner_id).and_then(|r| {
                if matches!(
                    r.summary.status,
                    RunnerStatus::Running | RunnerStatus::Stopping
                ) {
                    r.session.clone()
                } else {
                    None
                }
            })
        };
        if let Some(s) = session {
            s.write_input(data);
        }
    }

    pub fn clear(&self, runner_id: &str) {
        let session = {
            let map = self.runners.lock().expect("runners lock");
            map.get(runner_id).and_then(|r| r.session.clone())
        };
        if let Some(s) = session {
            s.clear();
            (self.emit)(ExtToWebviewMessage::RunnerSnapshot {
                runner_id: runner_id.to_string(),
                snapshot: s.get_snapshot(),
            });
        }
    }

    pub fn get_snapshot(&self, runner_id: &str) -> Option<TerminalSnapshot> {
        let map = self.runners.lock().expect("runners lock");
        map.get(runner_id)
            .and_then(|r| r.session.as_ref().map(|s| s.get_snapshot()))
    }

    pub fn get_states(&self) -> HashMap<String, RunnerStateSummary> {
        let map = self.runners.lock().expect("runners lock");
        map.iter()
            .map(|(k, v)| (k.clone(), v.summary.clone()))
            .collect()
    }

    pub fn kill_all(&self) {
        let mut map = self.runners.lock().expect("runners lock");
        for (_, rec) in map.drain() {
            if let Some(sess) = rec.session {
                sess.kill();
            }
        }
    }
}
