use std::fs;
use std::path::PathBuf;

use crate::protocol::{
    CustomCommandButton, DirectionMode, InputMode, ShellProfileId, TerminalSettings,
};

pub fn default_settings() -> TerminalSettings {
    TerminalSettings {
        default_shell: ShellProfileId::Auto,
        default_direction: DirectionMode::Auto,
        default_input_mode: InputMode::Direct,
        persian_font_family: "'Vazir', 'Vazirmatn', 'Vazirmatn Embedded', Tahoma, sans-serif"
            .to_string(),
        mono_font_family: "'Bahnschrift Light Condensed', 'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
            .to_string(),
        font_size: 14.0,
        line_height: 1.1,
        force_utf8_on_windows: true,
        bidi_isolate_tokens: true,
        scrollback_lines: 5000,
        custom_buttons: Vec::new(),
    }
}

fn config_file_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".rtl-terminal").join("config.json"))
}

pub fn load_settings() -> TerminalSettings {
    let Some(path) = config_file_path() else {
        return default_settings();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return default_settings();
    };
    serde_json::from_str::<TerminalSettings>(&raw).unwrap_or_else(|_| default_settings())
}

pub fn save_settings(settings: &TerminalSettings) {
    let Some(path) = config_file_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(settings) {
        let _ = fs::write(path, json);
    }
}

pub fn apply_setting_update(
    settings: &mut TerminalSettings,
    key: &str,
    value: serde_json::Value,
) {
    match key {
        "defaultShell" => {
            if let Ok(v) = serde_json::from_value::<ShellProfileId>(value) {
                settings.default_shell = v;
            }
        }
        "defaultDirection" => {
            if let Ok(v) = serde_json::from_value::<DirectionMode>(value) {
                settings.default_direction = v;
            }
        }
        "defaultInputMode" => {
            if let Ok(v) = serde_json::from_value::<InputMode>(value) {
                settings.default_input_mode = v;
            }
        }
        "persianFontFamily" => {
            if let Some(v) = value.as_str() {
                settings.persian_font_family = v.to_string();
            }
        }
        "monoFontFamily" => {
            if let Some(v) = value.as_str() {
                settings.mono_font_family = v.to_string();
            }
        }
        "fontSize" => {
            if let Some(v) = value.as_f64() {
                settings.font_size = v.clamp(10.0, 28.0);
            }
        }
        "lineHeight" => {
            if let Some(v) = value.as_f64() {
                settings.line_height = v.clamp(1.0, 2.5);
            }
        }
        "forceUtf8OnWindows" => {
            if let Some(v) = value.as_bool() {
                settings.force_utf8_on_windows = v;
            }
        }
        "bidiIsolateTokens" => {
            if let Some(v) = value.as_bool() {
                settings.bidi_isolate_tokens = v;
            }
        }
        "scrollbackLines" => {
            if let Some(v) = value.as_u64() {
                settings.scrollback_lines = (v as usize).clamp(500, 50_000);
            }
        }
        "customButtons" => {
            if let Ok(v) = serde_json::from_value::<Vec<CustomCommandButton>>(value) {
                settings.custom_buttons = v;
            }
        }
        _ => {}
    }
    save_settings(settings);
}
