use std::collections::HashMap;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DirectionMode {
    Auto,
    Rtl,
    Ltr,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InputMode {
    Direct,
    Composer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShellProfileId {
    Auto,
    Pwsh,
    Powershell,
    Cmd,
    Wsl,
    Gitbash,
    Bash,
    Zsh,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CustomButtonMode {
    Send,
    Runner,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ButtonVisibilityMode {
    Always,
    DefaultOnly,
    Profiles,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToastLevel {
    Info,
    Success,
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppAutoProfile {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    pub match_process: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direction: Option<DirectionMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_mode: Option<InputMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bidi_isolate_tokens: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub persian_font_family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mono_font_family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visible_button_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hide_buttons_when_inactive: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RunnerStatus {
    Idle,
    Running,
    Stopping,
    Exited,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellProfileInfo {
    pub id: ShellProfileId,
    pub label: String,
    pub executable: String,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCommandButton {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub label: String,
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub submit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<CustomButtonMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<ButtonVisibilityMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerStateSummary {
    pub runner_id: String,
    pub label: String,
    pub command: String,
    pub color: String,
    pub cwd: String,
    pub status: RunnerStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerEntry {
    pub name: String,
    pub full_path: String,
    pub is_directory: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreadcrumbItem {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub dir_path: String,
    pub parent_path: Option<String>,
    pub breadcrumbs: Vec<BreadcrumbItem>,
    pub entries: Vec<ExplorerEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyledSpan {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dim: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strikethrough: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inverse: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderedLine {
    pub id: i64,
    pub text: String,
    pub spans: Vec<StyledSpan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub session_id: String,
    pub title: String,
    pub shell_label: String,
    pub profile_id: ShellProfileId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_process: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exited: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshot {
    pub session_id: String,
    pub title: String,
    pub shell_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_process: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    pub is_alternate_screen: bool,
    pub cols: u16,
    pub rows: u16,
    pub cursor_x: u16,
    pub cursor_y: u16,
    pub cursor_visible: bool,
    pub bracketed_paste_mode: bool,
    pub committed_lines: Vec<RenderedLine>,
    pub viewport_lines: Vec<RenderedLine>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
}

fn default_toast_long_sec() -> u64 {
    10
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSettings {
    pub default_shell: ShellProfileId,
    pub default_direction: DirectionMode,
    pub default_input_mode: InputMode,
    pub persian_font_family: String,
    pub mono_font_family: String,
    pub font_size: f64,
    pub line_height: f64,
    pub force_utf8_on_windows: bool,
    pub bidi_isolate_tokens: bool,
    pub scrollback_lines: usize,
    #[serde(default = "default_toast_long_sec")]
    pub toast_on_long_command_sec: u64,
    #[serde(default = "default_true")]
    pub toast_on_runner_events: bool,
    #[serde(default)]
    pub custom_buttons: Vec<CustomCommandButton>,
    #[serde(default)]
    pub app_profiles: Vec<AppAutoProfile>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WebviewToExtMessage {
    Ready,
    #[serde(rename_all = "camelCase")]
    CreateSession {
        profile_id: Option<ShellProfileId>,
    },
    #[serde(rename_all = "camelCase")]
    CloseSession {
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    SwitchSession {
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Input {
        session_id: String,
        data: String,
    },
    #[serde(rename_all = "camelCase")]
    Resize {
        session_id: String,
        cols: u16,
        rows: u16,
    },
    #[serde(rename_all = "camelCase")]
    Clear {
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    OpenFile {
        path: String,
        line: Option<u32>,
        column: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    OpenExternal {
        url: String,
    },
    #[serde(rename_all = "camelCase")]
    UpdateSetting {
        key: String,
        value: serde_json::Value,
    },
    #[serde(rename_all = "camelCase")]
    SetFocusContext {
        #[allow(dead_code)]
        focused: bool,
    },
    OpenInEditor,
    #[serde(rename_all = "camelCase")]
    MoveSessionSurface {
        #[allow(dead_code)]
        session_id: String,
        #[allow(dead_code)]
        #[serde(default)]
        session_ids: Option<Vec<String>>,
        #[allow(dead_code)]
        target: String,
    },
    #[serde(rename_all = "camelCase")]
    CopyToClipboard {
        #[allow(dead_code)]
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    RestartSession {
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    BrowseDirectory {
        path: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    OpenTerminalInDir {
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    CdToDirectory {
        session_id: String,
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    RevealInOs {
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    RunnerStart {
        button: CustomCommandButton,
    },
    #[serde(rename_all = "camelCase")]
    RunnerStop {
        runner_id: String,
        force: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    RunnerRestart {
        button: CustomCommandButton,
    },
    #[serde(rename_all = "camelCase")]
    RunnerInput {
        runner_id: String,
        data: String,
    },
    #[serde(rename_all = "camelCase")]
    RunnerClear {
        runner_id: String,
    },
    #[serde(rename_all = "camelCase")]
    RunnerFocus {
        runner_id: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExtToWebviewMessage {
    #[serde(rename_all = "camelCase")]
    Init {
        settings: TerminalSettings,
        profiles: Vec<ShellProfileInfo>,
        sessions: Vec<SessionMeta>,
        active_session_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SessionsChanged {
        sessions: Vec<SessionMeta>,
        active_session_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Snapshot {
        snapshot: TerminalSnapshot,
    },
    #[serde(rename_all = "camelCase")]
    CommittedAppend {
        session_id: String,
        lines: Vec<RenderedLine>,
        viewport_lines: Vec<RenderedLine>,
        cursor_x: u16,
        cursor_y: u16,
        cursor_visible: bool,
        bracketed_paste_mode: bool,
        is_alternate_screen: bool,
        cols: u16,
        rows: u16,
    },
    #[serde(rename_all = "camelCase")]
    ViewportUpdate {
        session_id: String,
        viewport_lines: Vec<RenderedLine>,
        cursor_x: u16,
        cursor_y: u16,
        cursor_visible: bool,
        bracketed_paste_mode: bool,
        is_alternate_screen: bool,
        cols: u16,
        rows: u16,
    },
    #[serde(rename_all = "camelCase")]
    SessionExited {
        session_id: String,
        exit_code: i32,
    },
    #[serde(rename_all = "camelCase")]
    SessionTitleChanged {
        session_id: String,
        title: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        cwd: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        active_process: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    CommandCompleted {
        session_id: String,
        command: String,
        duration_ms: u64,
        title: String,
    },
    #[serde(rename_all = "camelCase")]
    ToastNotification {
        level: ToastLevel,
        title: String,
        body: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        url: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        session_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SettingsUpdated {
        settings: TerminalSettings,
    },
    #[serde(rename_all = "camelCase")]
    ClearView {
        session_id: String,
    },
    #[serde(rename_all = "camelCase")]
    ExplorerListing {
        listing: DirectoryListing,
    },
    #[serde(rename_all = "camelCase")]
    InstalledFonts {
        fonts: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    RunnersState {
        runners: HashMap<String, RunnerStateSummary>,
    },
    #[serde(rename_all = "camelCase")]
    RunnerSnapshot {
        runner_id: String,
        snapshot: TerminalSnapshot,
    },
    #[serde(rename_all = "camelCase")]
    RunnerCommittedAppend {
        runner_id: String,
        lines: Vec<RenderedLine>,
        viewport_lines: Vec<RenderedLine>,
        cursor_x: u16,
        cursor_y: u16,
        cursor_visible: bool,
        bracketed_paste_mode: bool,
        is_alternate_screen: bool,
        cols: u16,
        rows: u16,
    },
    #[serde(rename_all = "camelCase")]
    RunnerViewportUpdate {
        runner_id: String,
        viewport_lines: Vec<RenderedLine>,
        cursor_x: u16,
        cursor_y: u16,
        cursor_visible: bool,
        bracketed_paste_mode: bool,
        is_alternate_screen: bool,
        cols: u16,
        rows: u16,
    },
    #[serde(rename_all = "camelCase")]
    RunnerClearView {
        runner_id: String,
    },
    #[serde(rename_all = "camelCase")]
    OpenRunnerModal {
        runner_id: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_and_deserializes_camel_case_protocol_fields() {
        let incoming: WebviewToExtMessage = serde_json::from_str(
            r#"{"type":"cdToDirectory","sessionId":"session-1","path":"E:\\Project"}"#,
        )
        .unwrap();
        match incoming {
            WebviewToExtMessage::CdToDirectory { session_id, path } => {
                assert_eq!(session_id, "session-1");
                assert_eq!(path, "E:\\Project");
            }
            _ => panic!("unexpected variant"),
        }

        let outgoing = ExtToWebviewMessage::ViewportUpdate {
            session_id: "session-1".to_string(),
            viewport_lines: vec![],
            cursor_x: 2,
            cursor_y: 0,
            cursor_visible: true,
            bracketed_paste_mode: false,
            is_alternate_screen: false,
            cols: 100,
            rows: 30,
        };
        let json = serde_json::to_string(&outgoing).unwrap();
        assert!(json.contains("\"sessionId\":\"session-1\""));
        assert!(json.contains("\"viewportLines\":[]"));
        assert!(json.contains("\"cursorVisible\":true"));
    }
}
