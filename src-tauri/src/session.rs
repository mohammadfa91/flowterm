use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};

use crate::buffer::{update_sync_output_state, BufferUpdateResult, TerminalBufferEngine};
use crate::protocol::{
    ExtToWebviewMessage, RenderedLine, SessionMeta, ShellProfileId, TerminalSettings,
    TerminalSnapshot,
};
use crate::shells::{resolve_runner_launch, resolve_shell_launch};

#[derive(Debug, Clone)]
pub struct SessionOptions {
    pub initial_command: Option<String>,
    pub custom_title: Option<String>,
    pub runner_command: Option<String>,
}

enum WorkerEvent {
    Data(Vec<u8>),
    Resize(u16, u16),
    Clear,
    Eof,
}

fn build_viewport_signature(update: &BufferUpdateResult) -> String {
    let mut sig = format!(
        "{}:{}:{}:{}x{}:{},{}\n",
        if update.is_alternate_screen { 1 } else { 0 },
        if update.cursor_visible { 1 } else { 0 },
        if update.bracketed_paste_mode { 1 } else { 0 },
        update.cols,
        update.rows,
        update.cursor_x,
        update.cursor_y
    );
    for line in &update.viewport_lines {
        for s in &line.spans {
            sig.push_str(s.fg.as_deref().unwrap_or(""));
            sig.push(',');
            sig.push_str(s.bg.as_deref().unwrap_or(""));
            sig.push(',');
            sig.push(if s.bold.unwrap_or(false) { '1' } else { '0' });
            sig.push(if s.inverse.unwrap_or(false) { '1' } else { '0' });
            sig.push(':');
            sig.push_str(&s.text);
            sig.push('|');
        }
        sig.push('\n');
    }
    sig
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TerminalQuery {
    CursorPosition,
    OperatingStatus,
    PrimaryDa,
    SecondaryDa,
}

/// Scans VT output for terminal device/status queries across chunk boundaries.
fn detect_terminal_queries(chunk: &[u8], carry: &mut Vec<u8>) -> Vec<TerminalQuery> {
    let mut combined = Vec::with_capacity(carry.len() + chunk.len());
    combined.extend_from_slice(carry);
    combined.extend_from_slice(chunk);

    const PATTERNS: [(&[u8], TerminalQuery); 6] = [
        (b"\x1b[>0c", TerminalQuery::SecondaryDa),
        (b"\x1b[>c", TerminalQuery::SecondaryDa),
        (b"\x1b[6n", TerminalQuery::CursorPosition),
        (b"\x1b[5n", TerminalQuery::OperatingStatus),
        (b"\x1b[0c", TerminalQuery::PrimaryDa),
        (b"\x1b[c", TerminalQuery::PrimaryDa),
    ];

    let mut queries = Vec::new();
    let mut i = 0usize;
    let mut last_match_end = 0usize;

    while i < combined.len() {
        if combined[i] == 0x1b {
            let mut matched = false;
            for (pat, kind) in PATTERNS {
                if combined[i..].starts_with(pat) {
                    queries.push(kind);
                    i += pat.len();
                    last_match_end = i;
                    matched = true;
                    break;
                }
            }
            if matched {
                continue;
            }
        }
        i += 1;
    }

    carry.clear();
    let tail = &combined[last_match_end..];
    if let Some(esc_pos) = tail.iter().rposition(|&b| b == 0x1b) {
        let rem = &tail[esc_pos..];
        let keep = rem.len().min(5);
        carry.extend_from_slice(&rem[rem.len() - keep..]);
    }

    queries
}

const SHELL_BUILTINS: &[&str] = &[
    "cd", "sl", "set-location", "pushd", "popd", "cls", "clear", "clear-host", "pwd", "ls",
    "dir", "echo", "write-output", "write-host", "exit", "export", "set", "alias", "unset",
    "true", "false",
];

pub fn short_shell_name(profile_id: ShellProfileId, shell_label: &str) -> String {
    match profile_id {
        ShellProfileId::Pwsh => "pwsh".to_string(),
        ShellProfileId::Powershell => "powershell".to_string(),
        ShellProfileId::Cmd => "cmd".to_string(),
        ShellProfileId::Wsl => "wsl".to_string(),
        ShellProfileId::Gitbash | ShellProfileId::Bash => "bash".to_string(),
        ShellProfileId::Zsh => "zsh".to_string(),
        ShellProfileId::Auto => {
            let trimmed = shell_label.trim();
            if trimmed.is_empty() {
                "shell".to_string()
            } else {
                trimmed.to_string()
            }
        }
    }
}

pub fn extract_folder_name(cwd: &str) -> String {
    let cleaned = cwd.trim().trim_end_matches(|c| c == '/' || c == '\\');
    if cleaned.is_empty() {
        return String::new();
    }
    if cleaned.len() == 2 && cleaned.ends_with(':') && cleaned.as_bytes()[0].is_ascii_alphabetic() {
        return cleaned.to_string();
    }
    cleaned
        .split(|c| c == '/' || c == '\\')
        .filter(|s| !s.is_empty())
        .last()
        .unwrap_or(cleaned)
        .to_string()
}

fn strip_exe_suffix(s: &str) -> &str {
    let lower = s.to_ascii_lowercase();
    for ext in [".exe", ".cmd", ".bat", ".ps1"] {
        if lower.ends_with(ext) {
            return &s[..s.len() - ext.len()];
        }
    }
    s
}

pub fn normalize_osc_title(raw: &str) -> String {
    let collapsed: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut title = collapsed.trim();
    if title.is_empty() {
        return String::new();
    }
    for prefix in ["Administrator: ", "Select "] {
        if let Some(rest) = title.strip_prefix(prefix) {
            title = rest.trim();
        }
    }

    let bytes = title.as_bytes();
    let is_win_path = bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\';
    let is_unix_path = title.starts_with('/');
    let lower = title.to_ascii_lowercase();
    let has_script_ext = lower.ends_with(".exe")
        || lower.ends_with(".cmd")
        || lower.ends_with(".bat")
        || lower.ends_with(".ps1");

    if is_win_path || is_unix_path || has_script_ext {
        let unquoted = title.trim_matches(|c| c == '"' || c == '\'');
        let last_seg = unquoted
            .split(|c| c == '/' || c == '\\')
            .filter(|s| !s.is_empty())
            .last()
            .unwrap_or(unquoted);
        let stripped = strip_exe_suffix(last_seg).trim();
        if !stripped.is_empty() {
            return stripped.to_string();
        }
    }

    title.to_string()
}

pub fn extract_prompt_cwd(line_text: &str) -> Option<String> {
    let trimmed_start = line_text.trim_start();
    let rest = if let Some(after_ps) = trimmed_start.strip_prefix("PS") {
        let after_ws = after_ps.trim_start();
        if after_ws.len() == after_ps.len() {
            return None;
        }
        after_ws
    } else {
        trimmed_start
    };

    let b = rest.as_bytes();
    if b.len() < 3 || !b[0].is_ascii_alphabetic() || b[1] != b':' || b[2] != b'\\' {
        return None;
    }
    let gt_pos = rest.find('>')?;
    let candidate = &rest[..gt_pos];
    if candidate
        .chars()
        .any(|c| matches!(c, '<' | '>' | '|' | '*' | '?' | '"'))
    {
        return None;
    }
    let cleaned = candidate.trim().trim_end_matches('\\');
    if cleaned.len() == 2 && cleaned.ends_with(':') {
        Some(format!("{}\\", cleaned))
    } else {
        Some(cleaned.to_string())
    }
}

fn percent_decode_lossy(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn parse_osc7_cwd(data: &str) -> Option<String> {
    let trimmed = data.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("file://") {
        let after_scheme = &trimmed[7..];
        let path_part = match after_scheme.find('/') {
            Some(pos) => &after_scheme[pos..],
            None => "",
        };
        let decoded = percent_decode_lossy(path_part);
        let b = decoded.as_bytes();
        if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
            return Some(decoded[1..].replace('/', "\\"));
        }
        if decoded.is_empty() {
            None
        } else {
            Some(decoded)
        }
    } else {
        Some(trimmed.to_string())
    }
}

fn parse_osc_cwd_from_chunk(chunk: &[u8], carry: &mut Vec<u8>) -> Option<String> {
    let mut combined = Vec::with_capacity(carry.len() + chunk.len());
    combined.extend_from_slice(carry);
    combined.extend_from_slice(chunk);

    let mut latest_cwd: Option<String> = None;
    let mut i = 0usize;
    let mut last_complete_end = 0usize;

    while i + 1 < combined.len() {
        if combined[i] == 0x1b && combined[i + 1] == b']' {
            let body_start = i + 2;
            let mut j = body_start;
            let mut end_seq: Option<(usize, usize)> = None;
            while j < combined.len() {
                if combined[j] == 0x07 {
                    end_seq = Some((j, j + 1));
                    break;
                }
                if combined[j] == 0x1b && j + 1 < combined.len() && combined[j + 1] == b'\\' {
                    end_seq = Some((j, j + 2));
                    break;
                }
                j += 1;
            }
            if let Some((payload_end, next_i)) = end_seq {
                let payload = String::from_utf8_lossy(&combined[body_start..payload_end]);
                if let Some(rest) = payload.strip_prefix("7;") {
                    if let Some(dir) = parse_osc7_cwd(rest) {
                        latest_cwd = Some(dir);
                    }
                } else if let Some(rest) = payload.strip_prefix("9;9;") {
                    let dir = rest.trim();
                    if !dir.is_empty() {
                        latest_cwd = Some(dir.to_string());
                    }
                }
                last_complete_end = next_i;
                i = next_i;
                continue;
            }
        }
        i += 1;
    }

    carry.clear();
    let tail = &combined[last_complete_end..];
    if let Some(esc_pos) = tail.windows(2).rposition(|w| w == b"\x1b]") {
        let rem = &tail[esc_pos..];
        if rem.len() <= 512 {
            carry.extend_from_slice(rem);
        }
    } else if tail.ends_with(b"\x1b") {
        carry.push(0x1b);
    }

    latest_cwd
}

pub fn extract_submitted_command_name(raw_line: &str) -> Option<String> {
    let trimmed = raw_line.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut tokens: Vec<&str> = Vec::new();
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let start = i;
        if bytes[i] == b'"' || bytes[i] == b'\'' {
            let quote = bytes[i];
            i += 1;
            while i < bytes.len() && bytes[i] != quote {
                i += 1;
            }
            if i < bytes.len() {
                i += 1;
            }
        } else {
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                i += 1;
            }
        }
        tokens.push(&trimmed[start..i]);
    }

    let mut idx = 0;
    while idx < tokens.len() {
        let t = tokens[idx];
        let lower = t.to_ascii_lowercase();
        if t == "&" || t == "." || lower == "call" || lower == "start" {
            idx += 1;
            continue;
        }
        if let Some(eq_pos) = t.find('=') {
            let lhs = &t[..eq_pos];
            if !lhs.is_empty()
                && lhs.chars().enumerate().all(|(k, c)| {
                    c == '_' || c.is_ascii_alphabetic() || (k > 0 && c.is_ascii_digit())
                })
            {
                idx += 1;
                continue;
            }
        }
        break;
    }

    let raw_tok = *tokens.get(idx)?;
    let unquoted = raw_tok.trim_matches(|c| c == '"' || c == '\'').trim();
    if unquoted.is_empty() || unquoted.starts_with('-') || unquoted.starts_with('/') {
        return None;
    }

    let without_dot = unquoted
        .strip_prefix(".\\")
        .or_else(|| unquoted.strip_prefix("./"))
        .unwrap_or(unquoted);
    let last_seg = without_dot
        .split(|c| c == '/' || c == '\\')
        .filter(|s| !s.is_empty())
        .last()
        .unwrap_or(without_dot);
    let name = strip_exe_suffix(last_seg).trim();
    if name.is_empty() {
        return None;
    }
    let name_lower = name.to_ascii_lowercase();
    if SHELL_BUILTINS.contains(&name_lower.as_str()) {
        return None;
    }
    Some(name.to_string())
}

pub fn format_tab_title(process_name: &str, cwd: &str) -> String {
    let proc = process_name.trim();
    let proc = if proc.is_empty() { "shell" } else { proc };
    let folder = extract_folder_name(cwd);
    if folder.is_empty() {
        return proc.to_string();
    }
    let proc_lower = proc.to_ascii_lowercase();
    let folder_lower = folder.to_ascii_lowercase();
    if proc_lower == folder_lower
        || proc_lower.ends_with(&format!(" - {}", folder_lower))
        || proc_lower.ends_with(&format!("-{}", folder_lower))
    {
        return proc.to_string();
    }
    format!("{} - {}", proc, folder)
}

#[derive(Debug)]
struct TitleTracker {
    has_custom_title: bool,
    default_shell_name: String,
    osc_process_name: Option<String>,
    submitted_command: Option<String>,
    active_command_started: Option<(String, Instant)>,
    at_shell_prompt: bool,
    last_is_alternate_screen: bool,
    input_line_buffer: String,
}

fn is_shell_process_name(proc_name: &str, default_shell_name: &str) -> bool {
    let lower = proc_name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    if lower == default_shell_name.trim().to_ascii_lowercase() {
        return true;
    }
    let head = lower
        .split(" - ")
        .next()
        .unwrap_or(&lower)
        .trim();
    matches!(
        head,
        "shell"
            | "powershell"
            | "windows powershell"
            | "pwsh"
            | "powershell 7"
            | "cmd"
            | "command prompt"
            | "bash"
            | "git bash"
            | "zsh"
            | "wsl"
            | "sh"
            | "fish"
            | "nu"
            | "nushell"
    )
}

impl TitleTracker {
    fn new(has_custom_title: bool, default_shell_name: String) -> Self {
        Self {
            has_custom_title,
            default_shell_name,
            osc_process_name: None,
            submitted_command: None,
            active_command_started: None,
            at_shell_prompt: true,
            last_is_alternate_screen: false,
            input_line_buffer: String::new(),
        }
    }

    fn active_process(&self) -> String {
        let osc_is_shell = self
            .osc_process_name
            .as_deref()
            .map(|p| is_shell_process_name(p, &self.default_shell_name))
            .unwrap_or(false);
        if let Some(ref osc) = self.osc_process_name {
            if !osc_is_shell {
                osc.clone()
            } else {
                self.submitted_command
                    .clone()
                    .unwrap_or_else(|| osc.clone())
            }
        } else {
            self.submitted_command
                .clone()
                .unwrap_or_else(|| self.default_shell_name.clone())
        }
    }

    fn desired_title(&self, cwd: &str, current_title: &str) -> String {
        if self.has_custom_title {
            return current_title.to_string();
        }
        format_tab_title(&self.active_process(), cwd)
    }

    fn complete_active_command(&mut self) -> Option<(String, u64)> {
        self.active_command_started
            .take()
            .map(|(cmd, started)| (cmd, started.elapsed().as_millis() as u64))
    }

    fn feed_input(&mut self, data: &str) -> bool {
        if self.has_custom_title {
            return false;
        }
        // Strip ANSI escape sequences before collecting command line characters.
        let mut cleaned = String::with_capacity(data.len());
        let bytes = data.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == 0x1b {
                if i + 1 < bytes.len() && bytes[i + 1] == b'[' {
                    i += 2;
                    while i < bytes.len() && !(0x40..=0x7e).contains(&bytes[i]) {
                        i += 1;
                    }
                    if i < bytes.len() {
                        i += 1;
                    }
                    continue;
                } else if i + 1 < bytes.len() && bytes[i + 1] == b']' {
                    i += 2;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1b && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                    continue;
                } else if i + 1 < bytes.len() {
                    i += 2;
                    continue;
                }
            }
            let ch_str = &data[i..];
            if let Some(ch) = ch_str.chars().next() {
                cleaned.push(ch);
                i += ch.len_utf8();
            } else {
                i += 1;
            }
        }

        let mut changed = false;
        for ch in cleaned.chars() {
            if ch == '\r' || ch == '\n' {
                if self.at_shell_prompt && !self.last_is_alternate_screen {
                    if let Some(cmd) = extract_submitted_command_name(&self.input_line_buffer) {
                        self.submitted_command = Some(cmd.clone());
                        self.active_command_started = Some((cmd, Instant::now()));
                        self.at_shell_prompt = false;
                        changed = true;
                    }
                }
                self.input_line_buffer.clear();
            } else if ch == '\x7f' || ch == '\x08' {
                self.input_line_buffer.pop();
            } else if ch == '\x03' || ch == '\x15' {
                self.input_line_buffer.clear();
            } else if ch >= ' ' {
                self.input_line_buffer.push(ch);
            }
        }
        changed
    }
}

fn maybe_emit_title_update(
    session_id: &str,
    cwd_ref: &Arc<Mutex<String>>,
    title_ref: &Arc<Mutex<String>>,
    tracker_ref: &Arc<Mutex<TitleTracker>>,
    on_event: &Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync>,
) {
    let cwd = cwd_ref.lock().expect("cwd lock").clone();
    let (new_title_opt, active_proc) = {
        let mut title_guard = title_ref.lock().expect("title lock");
        let tracker = tracker_ref.lock().expect("tracker lock");
        let next = tracker.desired_title(&cwd, &title_guard);
        let proc_name = tracker.active_process();
        if next != *title_guard {
            *title_guard = next.clone();
            (Some(next), proc_name)
        } else {
            (None, proc_name)
        }
    };
    if let Some(title) = new_title_opt {
        on_event(ExtToWebviewMessage::SessionTitleChanged {
            session_id: session_id.to_string(),
            title,
            cwd: Some(cwd),
            active_process: Some(active_proc),
        });
    }
}

pub struct TerminalSession {
    pub session_id: String,
    pub profile_id: ShellProfileId,
    pub shell_label: String,
    title: Arc<Mutex<String>>,
    current_cwd: Arc<Mutex<String>>,
    #[allow(dead_code)]
    pub initial_command: Option<String>,
    exited: Arc<AtomicBool>,
    exit_code: Arc<Mutex<Option<i32>>>,
    buffer: Arc<Mutex<TerminalBufferEngine>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    child: Arc<Mutex<Box<dyn Child + Send>>>,
    worker_tx: mpsc::Sender<WorkerEvent>,
    title_tracker: Arc<Mutex<TitleTracker>>,
    on_event: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync>,
}

impl TerminalSession {
    pub fn spawn(
        session_id: String,
        requested_profile: ShellProfileId,
        settings: &TerminalSettings,
        cwd: String,
        cols: u16,
        rows: u16,
        options: SessionOptions,
        on_event: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync>,
    ) -> Result<Self, String> {
        let launch = if let Some(ref runner_cmd) = options.runner_command {
            resolve_runner_launch(requested_profile, runner_cmd, settings.force_utf8_on_windows)
        } else {
            resolve_shell_launch(requested_profile, settings.force_utf8_on_windows)
        };

        let profile_id = launch.profile.id;
        let shell_label = launch.profile.label.clone();
        let default_shell_name = short_shell_name(profile_id, &shell_label);
        let has_custom_title = options.custom_title.is_some();
        let initial_title = options
            .custom_title
            .clone()
            .unwrap_or_else(|| format_tab_title(&default_shell_name, &cwd));
        let title_arc = Arc::new(Mutex::new(initial_title));
        let cwd_arc = Arc::new(Mutex::new(cwd.clone()));
        let title_tracker = Arc::new(Mutex::new(TitleTracker::new(
            has_custom_title,
            default_shell_name,
        )));
        let initial_command = if options.runner_command.is_some() {
            None
        } else {
            options.initial_command.clone()
        };

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(5),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {}", e))?;

        let mut cmd = CommandBuilder::new(&launch.profile.executable);
        cmd.args(&launch.args);
        cmd.cwd(&cwd);
        for (k, v) in &launch.env_overrides {
            cmd.env(k, v);
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn {}: {}", launch.profile.executable, e))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to take PTY writer: {}", e))?;

        let buffer = Arc::new(Mutex::new(TerminalBufferEngine::new(
            cols.max(20),
            rows.max(5),
            settings.scrollback_lines,
        )));
        let writer = Arc::new(Mutex::new(writer));
        let master = Arc::new(Mutex::new(pair.master));
        let child: Arc<Mutex<Box<dyn Child + Send>>> = Arc::new(Mutex::new(child));
        let exited = Arc::new(AtomicBool::new(false));
        let exit_code = Arc::new(Mutex::new(None));

        let (worker_tx, worker_rx) = mpsc::channel::<WorkerEvent>();

        // Reader thread
        let reader_tx = worker_tx.clone();
        let writer_for_init = Arc::clone(&writer);
        let init_cmd = initial_command.clone();
        let exited_for_init = Arc::clone(&exited);
        thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut init_sent = false;
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => {
                        let _ = reader_tx.send(WorkerEvent::Eof);
                        break;
                    }
                    Ok(n) => {
                        if !init_sent {
                            init_sent = true;
                            if let Some(ref cmd_str) = init_cmd {
                                let w = Arc::clone(&writer_for_init);
                                let ex = Arc::clone(&exited_for_init);
                                let cmd_owned = cmd_str
                                    .replace("\r\n", "\n")
                                    .replace('\n', "\r");
                                thread::spawn(move || {
                                    thread::sleep(Duration::from_millis(350));
                                    if !ex.load(Ordering::SeqCst) {
                                        if let Ok(mut guard) = w.lock() {
                                            let _ = guard.write_all(cmd_owned.as_bytes());
                                            let _ = guard.write_all(b"\r");
                                            let _ = guard.flush();
                                        }
                                    }
                                });
                            }
                        }
                        let _ = reader_tx.send(WorkerEvent::Data(buf[..n].to_vec()));
                    }
                }
            }
        });

        // Coalescing & DEC 2026 synchronized output worker thread
        let buf_ref = Arc::clone(&buffer);
        let writer_for_worker = Arc::clone(&writer);
        let child_ref = Arc::clone(&child);
        let exited_ref = Arc::clone(&exited);
        let exit_code_ref = Arc::clone(&exit_code);
        let sid_clone = session_id.clone();
        let title_ref = Arc::clone(&title_arc);
        let cwd_ref = Arc::clone(&cwd_arc);
        let tracker_ref = Arc::clone(&title_tracker);
        let shell_label_clone = shell_label.clone();
        let on_event_worker = Arc::clone(&on_event);

        thread::spawn(move || {
            let mut pending_bytes: Vec<u8> = Vec::new();
            let mut pending_committed: Vec<RenderedLine> = Vec::new();
            let mut sync_active = false;
            let mut sync_carry = String::new();
            let mut query_carry: Vec<u8> = Vec::new();
            let mut osc_cwd_carry: Vec<u8> = Vec::new();
            let mut last_raw_osc_title = String::new();
            let mut sync_started_at: Option<Instant> = None;
            let mut last_signature: Option<String> = None;
            let mut has_unemitted_changes = false;
            let mut pending_snapshot = false;

            let mut flush_batch = |bytes: &mut Vec<u8>,
                               pending_committed: &mut Vec<RenderedLine>,
                               last_sig: &mut Option<String>,
                               has_unemitted: &mut bool,
                               pending_snap: &mut bool,
                               force_flush: bool| {
                if bytes.is_empty() && !(force_flush && *has_unemitted) {
                    return;
                }
                let (update, screen_title_opt) = if let Ok(mut eng) = buf_ref.lock() {
                    if !bytes.is_empty() {
                        let res = eng.write(bytes);
                        bytes.clear();
                        if res.needs_snapshot {
                            pending_committed.clear();
                            *pending_snap = true;
                        } else if !res.newly_committed.is_empty() && !*pending_snap {
                            pending_committed.extend(res.newly_committed.clone());
                        }
                        *has_unemitted = true;
                        let st = eng.title();
                        (Some(res), Some(st))
                    } else if force_flush && *has_unemitted {
                        let st = eng.title();
                        (Some(eng.collect_current_update()), Some(st))
                    } else {
                        (None, None)
                    }
                } else {
                    (None, None)
                };

                if let (Some(ref upd), Some(raw_title)) = (&update, screen_title_opt) {
                    let mut should_refresh = false;
                    let mut completed_cmd: Option<(String, u64)> = None;
                    if let Ok(mut tr) = tracker_ref.lock() {
                        tr.last_is_alternate_screen = upd.is_alternate_screen;
                        if raw_title != last_raw_osc_title {
                            last_raw_osc_title = raw_title.clone();
                            let norm = normalize_osc_title(&raw_title);
                            if !norm.is_empty() {
                                if norm.eq_ignore_ascii_case(&tr.default_shell_name) {
                                    tr.submitted_command = None;
                                    if completed_cmd.is_none() {
                                        completed_cmd = tr.complete_active_command();
                                    }
                                }
                                tr.osc_process_name = Some(norm);
                                should_refresh = true;
                            }
                        }
                        if !upd.is_alternate_screen {
                            if let Some(cursor_line) = upd.viewport_lines.get(upd.cursor_y as usize)
                            {
                                if let Some(prompt_cwd) = extract_prompt_cwd(&cursor_line.text) {
                                    if let Ok(mut cwd_g) = cwd_ref.lock() {
                                        if *cwd_g != prompt_cwd {
                                            *cwd_g = prompt_cwd;
                                            should_refresh = true;
                                        }
                                    }
                                    tr.at_shell_prompt = true;
                                    tr.submitted_command = None;
                                    if completed_cmd.is_none() {
                                        completed_cmd = tr.complete_active_command();
                                    }
                                    if cursor_line.text.trim().ends_with('>') {
                                        let osc_not_shell = tr
                                            .osc_process_name
                                            .as_deref()
                                            .map(|p| !p.eq_ignore_ascii_case(&tr.default_shell_name))
                                            .unwrap_or(false);
                                        if osc_not_shell {
                                            tr.osc_process_name = None;
                                            should_refresh = true;
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let Some((cmd, duration_ms)) = completed_cmd {
                        let cur_title = title_ref.lock().expect("title lock").clone();
                        on_event_worker(ExtToWebviewMessage::CommandCompleted {
                            session_id: sid_clone.clone(),
                            command: cmd,
                            duration_ms,
                            title: cur_title,
                        });
                    }
                    if should_refresh {
                        maybe_emit_title_update(
                            &sid_clone,
                            &cwd_ref,
                            &title_ref,
                            &tracker_ref,
                            &on_event_worker,
                        );
                    }
                }

                if !force_flush || !*has_unemitted {
                    return;
                }

                let Some(upd) = update else {
                    return;
                };
                *has_unemitted = false;

                let sig = build_viewport_signature(&upd);
                if *pending_snap || upd.needs_snapshot {
                    *pending_snap = false;
                    pending_committed.clear();
                    *last_sig = Some(sig);
                    let committed_lines = buf_ref
                        .lock()
                        .map(|eng| eng.committed_lines_clone())
                        .unwrap_or_default();
                    let exit = exit_code_ref.lock().ok().and_then(|g| *g);
                    let current_title = title_ref.lock().expect("title lock").clone();
                    let active_proc = tracker_ref.lock().ok().map(|t| t.active_process());
                    let cur_cwd = cwd_ref.lock().ok().map(|c| c.clone());
                    on_event_worker(ExtToWebviewMessage::Snapshot {
                        snapshot: TerminalSnapshot {
                            session_id: sid_clone.clone(),
                            title: current_title,
                            shell_label: shell_label_clone.clone(),
                            active_process: active_proc,
                            cwd: cur_cwd,
                            is_alternate_screen: upd.is_alternate_screen,
                            cols: upd.cols,
                            rows: upd.rows,
                            cursor_x: upd.cursor_x,
                            cursor_y: upd.cursor_y,
                            cursor_visible: upd.cursor_visible,
                            bracketed_paste_mode: upd.bracketed_paste_mode,
                            committed_lines,
                            viewport_lines: upd.viewport_lines,
                            exit_code: exit,
                        },
                    });
                } else if !pending_committed.is_empty() {
                    let committed = std::mem::take(pending_committed);
                    *last_sig = Some(sig);
                    on_event_worker(ExtToWebviewMessage::CommittedAppend {
                        session_id: sid_clone.clone(),
                        lines: committed,
                        viewport_lines: upd.viewport_lines,
                        cursor_x: upd.cursor_x,
                        cursor_y: upd.cursor_y,
                        cursor_visible: upd.cursor_visible,
                        bracketed_paste_mode: upd.bracketed_paste_mode,
                        is_alternate_screen: upd.is_alternate_screen,
                        cols: upd.cols,
                        rows: upd.rows,
                    });
                } else if last_sig.as_deref() != Some(sig.as_str()) {
                    *last_sig = Some(sig);
                    on_event_worker(ExtToWebviewMessage::ViewportUpdate {
                        session_id: sid_clone.clone(),
                        viewport_lines: upd.viewport_lines,
                        cursor_x: upd.cursor_x,
                        cursor_y: upd.cursor_y,
                        cursor_visible: upd.cursor_visible,
                        bracketed_paste_mode: upd.bracketed_paste_mode,
                        is_alternate_screen: upd.is_alternate_screen,
                        cols: upd.cols,
                        rows: upd.rows,
                    });
                }
            };

            loop {
                let timeout = if !pending_bytes.is_empty() || has_unemitted_changes || sync_active {
                    Duration::from_millis(12)
                } else {
                    Duration::from_secs(60)
                };

                match worker_rx.recv_timeout(timeout) {
                    Ok(WorkerEvent::Data(chunk)) => {
                        let lossy = String::from_utf8_lossy(&chunk);
                        let st = update_sync_output_state(sync_active, &lossy, &mut sync_carry);
                        sync_active = st.active;
                        if sync_active && sync_started_at.is_none() {
                            sync_started_at = Some(Instant::now());
                        } else if !sync_active {
                            sync_started_at = None;
                        }
                        pending_bytes.extend_from_slice(&chunk);

                        if let Some(osc_cwd) = parse_osc_cwd_from_chunk(&chunk, &mut osc_cwd_carry) {
                            let changed = {
                                let mut cwd_g = cwd_ref.lock().expect("cwd lock");
                                if *cwd_g != osc_cwd {
                                    *cwd_g = osc_cwd;
                                    true
                                } else {
                                    false
                                }
                            };
                            if changed {
                                maybe_emit_title_update(
                                    &sid_clone,
                                    &cwd_ref,
                                    &title_ref,
                                    &tracker_ref,
                                    &on_event_worker,
                                );
                            }
                        }

                        let queries = detect_terminal_queries(&chunk, &mut query_carry);
                        if !queries.is_empty() {
                            flush_batch(
                                &mut pending_bytes,
                                &mut pending_committed,
                                &mut last_signature,
                                &mut has_unemitted_changes,
                                &mut pending_snapshot,
                                false,
                            );
                            let (row, col) = buf_ref
                                .lock()
                                .map(|eng| eng.cursor_position())
                                .unwrap_or((0, 0));
                            if let Ok(mut guard) = writer_for_worker.lock() {
                                for q in queries {
                                    let reply: Vec<u8> = match q {
                                        TerminalQuery::CursorPosition => {
                                            format!("\x1b[{};{}R", row + 1, col + 1).into_bytes()
                                        }
                                        TerminalQuery::OperatingStatus => b"\x1b[0n".to_vec(),
                                        TerminalQuery::PrimaryDa => b"\x1b[?1;2c".to_vec(),
                                        TerminalQuery::SecondaryDa => b"\x1b[>0;276;0c".to_vec(),
                                    };
                                    let _ = guard.write_all(&reply);
                                }
                                let _ = guard.flush();
                            }
                        }

                        if st.saw_end {
                            flush_batch(
                                &mut pending_bytes,
                                &mut pending_committed,
                                &mut last_signature,
                                &mut has_unemitted_changes,
                                &mut pending_snapshot,
                                true,
                            );
                        } else if pending_bytes.len() > 65_536 {
                            flush_batch(
                                &mut pending_bytes,
                                &mut pending_committed,
                                &mut last_signature,
                                &mut has_unemitted_changes,
                                &mut pending_snapshot,
                                !sync_active,
                            );
                        }
                    }
                    Ok(WorkerEvent::Resize(c, r)) => {
                        if !pending_bytes.is_empty() {
                            flush_batch(
                                &mut pending_bytes,
                                &mut pending_committed,
                                &mut last_signature,
                                &mut has_unemitted_changes,
                                &mut pending_snapshot,
                                false,
                            );
                        }
                        if let Ok(mut eng) = buf_ref.lock() {
                            let upd = eng.resize(c, r);
                            let committed_lines = eng.committed_lines_clone();
                            let sig = build_viewport_signature(&upd);
                            last_signature = Some(sig);
                            pending_committed.clear();
                            pending_snapshot = false;
                            has_unemitted_changes = false;
                            let exit = exit_code_ref.lock().ok().and_then(|g| *g);
                            let current_title = title_ref.lock().expect("title lock").clone();
                            let active_proc = tracker_ref.lock().ok().map(|t| t.active_process());
                            let cur_cwd = cwd_ref.lock().ok().map(|c| c.clone());
                            on_event_worker(ExtToWebviewMessage::Snapshot {
                                snapshot: TerminalSnapshot {
                                    session_id: sid_clone.clone(),
                                    title: current_title,
                                    shell_label: shell_label_clone.clone(),
                                    active_process: active_proc,
                                    cwd: cur_cwd,
                                    is_alternate_screen: upd.is_alternate_screen,
                                    cols: upd.cols,
                                    rows: upd.rows,
                                    cursor_x: upd.cursor_x,
                                    cursor_y: upd.cursor_y,
                                    cursor_visible: upd.cursor_visible,
                                    bracketed_paste_mode: upd.bracketed_paste_mode,
                                    committed_lines,
                                    viewport_lines: upd.viewport_lines,
                                    exit_code: exit,
                                },
                            });
                        }
                    }
                    Ok(WorkerEvent::Clear) => {
                        pending_bytes.clear();
                        pending_committed.clear();
                        last_signature = None;
                        has_unemitted_changes = false;
                        pending_snapshot = false;
                        if let Ok(mut eng) = buf_ref.lock() {
                            eng.clear();
                        }
                        on_event_worker(ExtToWebviewMessage::ClearView {
                            session_id: sid_clone.clone(),
                        });
                    }
                    Ok(WorkerEvent::Eof) => {
                        flush_batch(
                            &mut pending_bytes,
                            &mut pending_committed,
                            &mut last_signature,
                            &mut has_unemitted_changes,
                            &mut pending_snapshot,
                            true,
                        );
                        let code = if let Ok(mut ch) = child_ref.lock() {
                            ch.wait().map(|s| s.exit_code() as i32).unwrap_or(0)
                        } else {
                            0
                        };
                        exited_ref.store(true, Ordering::SeqCst);
                        if let Ok(mut ec) = exit_code_ref.lock() {
                            *ec = Some(code);
                        }
                        on_event_worker(ExtToWebviewMessage::SessionExited {
                            session_id: sid_clone.clone(),
                            exit_code: code,
                        });
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if sync_active {
                            if sync_started_at.map(|t| t.elapsed() >= Duration::from_millis(150)).unwrap_or(false) {
                                sync_active = false;
                                sync_started_at = None;
                            }
                        }
                        if (!pending_bytes.is_empty() || has_unemitted_changes) && !sync_active {
                            flush_batch(
                                &mut pending_bytes,
                                &mut pending_committed,
                                &mut last_signature,
                                &mut has_unemitted_changes,
                                &mut pending_snapshot,
                                true,
                            );
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        Ok(Self {
            session_id,
            profile_id,
            shell_label,
            title: title_arc,
            current_cwd: cwd_arc,
            initial_command,
            exited,
            exit_code,
            buffer,
            writer,
            master,
            child,
            worker_tx,
            title_tracker,
            on_event,
        })
    }

    pub fn title(&self) -> String {
        self.title.lock().expect("title lock").clone()
    }

    pub fn current_cwd(&self) -> String {
        self.current_cwd.lock().expect("cwd lock").clone()
    }

    pub fn set_cwd(&self, cwd: &str) {
        let trimmed = cwd.trim();
        if trimmed.is_empty() {
            return;
        }
        {
            let mut g = self.current_cwd.lock().expect("cwd lock");
            *g = trimmed.to_string();
        }
        maybe_emit_title_update(
            &self.session_id,
            &self.current_cwd,
            &self.title,
            &self.title_tracker,
            &self.on_event,
        );
    }

    pub fn is_exited(&self) -> bool {
        self.exited.load(Ordering::SeqCst)
    }

    pub fn exit_code(&self) -> Option<i32> {
        self.exit_code.lock().ok().and_then(|g| *g)
    }

    pub fn get_meta(&self) -> SessionMeta {
        let active_process = self
            .title_tracker
            .lock()
            .ok()
            .map(|t| t.active_process());
        SessionMeta {
            session_id: self.session_id.clone(),
            title: self.title(),
            shell_label: self.shell_label.clone(),
            profile_id: self.profile_id,
            active_process,
            cwd: Some(self.current_cwd()),
            exited: if self.is_exited() { Some(true) } else { None },
            exit_code: self.exit_code(),
        }
    }

    pub fn get_snapshot(&self) -> TerminalSnapshot {
        let mut eng = self.buffer.lock().expect("buffer lock");
        let snap = eng.get_snapshot();
        let active_process = self
            .title_tracker
            .lock()
            .ok()
            .map(|t| t.active_process());
        TerminalSnapshot {
            session_id: self.session_id.clone(),
            title: self.title(),
            shell_label: self.shell_label.clone(),
            active_process,
            cwd: Some(self.current_cwd()),
            is_alternate_screen: snap.is_alternate_screen,
            cols: snap.cols,
            rows: snap.rows,
            cursor_x: snap.cursor_x,
            cursor_y: snap.cursor_y,
            cursor_visible: snap.cursor_visible,
            bracketed_paste_mode: snap.bracketed_paste_mode,
            committed_lines: snap.committed_lines,
            viewport_lines: snap.viewport_lines,
            exit_code: self.exit_code(),
        }
    }

    pub fn write_input(&self, data: &str) {
        if self.is_exited() {
            return;
        }
        let changed = {
            self.title_tracker
                .lock()
                .map(|mut tr| tr.feed_input(data))
                .unwrap_or(false)
        };
        if changed {
            maybe_emit_title_update(
                &self.session_id,
                &self.current_cwd,
                &self.title,
                &self.title_tracker,
                &self.on_event,
            );
        }
        if let Ok(mut guard) = self.writer.lock() {
            let _ = guard.write_all(data.as_bytes());
            let _ = guard.flush();
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let safe_cols = cols.clamp(20, 500);
        let safe_rows = rows.clamp(5, 200);
        if let Ok(eng) = self.buffer.lock() {
            if eng.cols() == safe_cols && eng.rows() == safe_rows {
                return;
            }
        }
        if let Ok(m) = self.master.lock() {
            let _ = m.resize(PtySize {
                rows: safe_rows,
                cols: safe_cols,
                pixel_width: 0,
                pixel_height: 0,
            });
        }
        let _ = self.worker_tx.send(WorkerEvent::Resize(safe_cols, safe_rows));
    }

    pub fn clear(&self) {
        let _ = self.worker_tx.send(WorkerEvent::Clear);
    }

    pub fn kill(&self) {
        self.exited.store(true, Ordering::SeqCst);
        if let Ok(mut ch) = self.child.lock() {
            let _ = ch.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::default_settings;

    #[test]
    fn detects_terminal_queries_across_split_chunks() {
        let mut carry = Vec::new();
        assert_eq!(detect_terminal_queries(b"hello\x1b[", &mut carry), vec![]);
        assert_eq!(
            detect_terminal_queries(b"6nworld", &mut carry),
            vec![TerminalQuery::CursorPosition]
        );
        assert_eq!(
            detect_terminal_queries(b"\x1b[5n\x1b[c\x1b[0c\x1b[>c\x1b[>0c", &mut carry),
            vec![
                TerminalQuery::OperatingStatus,
                TerminalQuery::PrimaryDa,
                TerminalQuery::PrimaryDa,
                TerminalQuery::SecondaryDa,
                TerminalQuery::SecondaryDa,
            ]
        );
        // Should not re-fire on subsequent plain text
        assert_eq!(detect_terminal_queries(b"more text", &mut carry), vec![]);
    }

    #[test]
    fn spawns_shell_and_echoes_input() {
        let saw_event = Arc::new(AtomicBool::new(false));
        let saw_event_cb = Arc::clone(&saw_event);
        let cb: Arc<dyn Fn(ExtToWebviewMessage) + Send + Sync> = Arc::new(move |_msg| {
            saw_event_cb.store(true, Ordering::SeqCst);
        });

        let sess = TerminalSession::spawn(
            "test-pty".to_string(),
            ShellProfileId::Auto,
            &default_settings(),
            std::env::temp_dir().to_string_lossy().into_owned(),
            80,
            24,
            SessionOptions {
                initial_command: None,
                custom_title: None,
                runner_command: None,
            },
            cb,
        )
        .expect("spawn PTY");

        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            let snap = sess.get_snapshot();
            let has_text = snap
                .viewport_lines
                .iter()
                .any(|l| !l.text.trim().is_empty())
                || !snap.committed_lines.is_empty();
            if saw_event.load(Ordering::SeqCst) && has_text {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        sess.write_input("echo RTL_PTY_INPUT_OK\r");

        let mut echoed = false;
        let wait_echo = Instant::now();
        while wait_echo.elapsed() < Duration::from_secs(5) {
            let snap = sess.get_snapshot();
            if snap
                .committed_lines
                .iter()
                .chain(snap.viewport_lines.iter())
                .any(|l| l.text.contains("RTL_PTY_INPUT_OK"))
            {
                echoed = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        sess.kill();
        assert!(echoed, "expected echoed RTL_PTY_INPUT_OK in PTY snapshot");
    }

    #[test]
    fn normalizes_and_formats_tab_titles_and_prompts() {
        assert_eq!(
            normalize_osc_title("C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"),
            "powershell"
        );
        assert_eq!(normalize_osc_title("agy"), "agy");
        assert_eq!(
            normalize_osc_title("Administrator: Windows PowerShell"),
            "Windows PowerShell"
        );

        assert_eq!(
            format_tab_title("agy", "E:\\Project\\EsmFamil\\Application"),
            "agy - Application"
        );
        assert_eq!(
            format_tab_title("agy - Application", "E:\\Project\\EsmFamil\\Application"),
            "agy - Application"
        );
        assert_eq!(format_tab_title("powershell", "E:\\"), "powershell - E:");

        assert_eq!(
            extract_prompt_cwd("PS E:\\Project\\EsmFamil\\Application> ").as_deref(),
            Some("E:\\Project\\EsmFamil\\Application")
        );
        assert_eq!(extract_submitted_command_name("agy").as_deref(), Some("agy"));
        assert_eq!(
            extract_submitted_command_name(".\\build.ps1 --release").as_deref(),
            Some("build")
        );
        assert_eq!(extract_submitted_command_name("cd .."), None);
        assert_eq!(extract_submitted_command_name("cls"), None);
    }
}
