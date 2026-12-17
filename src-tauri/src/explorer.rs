use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use crate::protocol::{BreadcrumbItem, DirectoryListing, ExplorerEntry, ShellProfileId};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const EXTERNAL_EXTENSIONS: &[&str] = &[
    "docx", "doc", "xlsx", "xls", "pptx", "ppt", "pdf", "zip", "rar", "7z", "tar", "gz", "exe",
    "msi", "mp4", "mp3", "wav", "avi", "mkv", "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico",
];

pub fn is_external_app_extension(file_path: &str) -> bool {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(ext.as_deref(), Some(e) if EXTERNAL_EXTENSIONS.contains(&e))
}

pub fn tilde_base_dir() -> PathBuf {
    dirs::home_dir()
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn expand_tilde_path_with_dirs(
    raw: &str,
    home_dir: &Path,
    docs_dir: Option<&Path>,
) -> String {
    let trimmed = raw.trim();
    if trimmed == "~" || trimmed == "~/" || trimmed == "~\\" {
        return clean_display_path(home_dir);
    }
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        let segments: Vec<&str> = rest.split(['/', '\\']).filter(|s| !s.is_empty()).collect();
        let mut home_candidate = home_dir.to_path_buf();
        for seg in &segments {
            home_candidate.push(seg);
        }
        if !segments.is_empty() && !home_candidate.exists() {
            if let Some(docs) = docs_dir {
                let mut docs_candidate = docs.to_path_buf();
                for seg in &segments {
                    docs_candidate.push(seg);
                }
                if docs_candidate.exists() {
                    return clean_display_path(&docs_candidate);
                }
            }
        }
        return clean_display_path(&home_candidate);
    }
    raw.to_string()
}

pub fn expand_tilde_path(raw: &str) -> String {
    let home = tilde_base_dir();
    let docs = if cfg!(windows) {
        dirs::document_dir()
    } else {
        None
    };
    expand_tilde_path_with_dirs(raw, &home, docs.as_deref())
}

pub fn format_shell_cd_command(dir_path: &str, profile_id: ShellProfileId) -> String {
    let expanded = expand_tilde_path(dir_path);
    if profile_id == ShellProfileId::Pwsh
        || profile_id == ShellProfileId::Powershell
        || (profile_id == ShellProfileId::Auto && cfg!(windows))
    {
        let escaped = expanded.replace('\'', "''");
        return format!("Set-Location -LiteralPath '{}'\r", escaped);
    }
    if profile_id == ShellProfileId::Cmd {
        return format!("cd /d \"{}\"\r", expanded);
    }
    let escaped = expanded.replace('\'', "'\\''");
    format!("cd '{}'\r", escaped)
}

fn clean_display_path(p: &Path) -> String {
    let raw = p.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        if let Some(stripped) = raw.strip_prefix("\\\\?\\") {
            return stripped.to_string();
        }
    }
    raw
}

pub fn build_breadcrumbs(dir_path: &Path) -> Vec<BreadcrumbItem> {
    let mut crumbs = Vec::new();
    let mut acc = PathBuf::new();

    for comp in dir_path.components() {
        match comp {
            Component::Prefix(prefix) => {
                acc.push(prefix.as_os_str());
            }
            Component::RootDir => {
                acc.push(comp.as_os_str());
                let full = clean_display_path(&acc);
                let label = if full.ends_with('\\') && full.len() > 1 {
                    full[..full.len() - 1].to_string()
                } else {
                    full.clone()
                };
                crumbs.push(BreadcrumbItem { label, path: full });
            }
            Component::Normal(part) => {
                acc.push(part);
                crumbs.push(BreadcrumbItem {
                    label: part.to_string_lossy().into_owned(),
                    path: clean_display_path(&acc),
                });
            }
            _ => {}
        }
    }

    crumbs
}

pub fn list_directory(dir_path: &str) -> DirectoryListing {
    let expanded = expand_tilde_path(dir_path);
    let resolved = fs::canonicalize(&expanded).unwrap_or_else(|_| PathBuf::from(&expanded));
    let resolved_str = clean_display_path(&resolved);
    let parent_path = resolved
        .parent()
        .filter(|p| *p != resolved.as_path())
        .map(clean_display_path);
    let breadcrumbs = build_breadcrumbs(&resolved);

    match fs::read_dir(&resolved) {
        Ok(read_dir) => {
            let mut entries = Vec::new();
            for item in read_dir.flatten() {
                let path = item.path();
                let name = item.file_name().to_string_lossy().into_owned();
                let mut is_directory = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
                let mut size = None;
                let mut modified_ms = None;

                if let Ok(meta) = fs::metadata(&path) {
                    is_directory = meta.is_dir();
                    if !is_directory {
                        size = Some(meta.len());
                    }
                    if let Ok(mtime) = meta.modified() {
                        if let Ok(dur) = mtime.duration_since(UNIX_EPOCH) {
                            modified_ms = Some(dur.as_millis() as u64);
                        }
                    }
                }

                entries.push(ExplorerEntry {
                    name,
                    full_path: clean_display_path(&path),
                    is_directory,
                    size,
                    modified_ms,
                });
            }

            entries.sort_by(|a, b| match (a.is_directory, b.is_directory) {
                (true, false) => std::cmp::Ordering::Less,
                (false, true) => std::cmp::Ordering::Greater,
                _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
            });

            DirectoryListing {
                dir_path: resolved_str,
                parent_path,
                breadcrumbs,
                entries,
                error: None,
            }
        }
        Err(err) => DirectoryListing {
            dir_path: resolved_str,
            parent_path,
            breadcrumbs,
            entries: Vec::new(),
            error: Some(err.to_string()),
        },
    }
}

pub fn open_file_in_desktop(file_path: &str, line: Option<u32>, column: Option<u32>) {
    let expanded = expand_tilde_path(file_path);
    let file_path = expanded.as_str();
    if is_external_app_extension(file_path) {
        let _ = open::that(file_path);
        return;
    }

    let target = match (line, column) {
        (Some(l), Some(c)) if l > 0 => format!("{}:{}:{}", file_path, l, c.max(1)),
        (Some(l), None) if l > 0 => format!("{}:{}", file_path, l),
        _ => file_path.to_string(),
    };

    #[cfg(windows)]
    let code_res = Command::new("code.cmd")
        .args(["-g", &target])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    #[cfg(not(windows))]
    let code_res = Command::new("code").args(["-g", &target]).spawn();

    if code_res.is_err() {
        let _ = open::that(file_path);
    }
}

pub fn reveal_in_os(target_path: &str) {
    let expanded = expand_tilde_path(target_path);
    let target_path = expanded.as_str();
    #[cfg(windows)]
    {
        let p = Path::new(target_path);
        if p.is_dir() {
            let _ = Command::new("explorer.exe").arg(target_path).spawn();
        } else {
            let _ = Command::new("explorer.exe")
                .arg(format!("/select,{}", target_path))
                .spawn();
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").args(["-R", target_path]).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = Path::new(target_path)
            .parent()
            .unwrap_or_else(|| Path::new(target_path));
        let _ = open::that(dir);
    }
}

pub fn open_external_url(url: &str) {
    let _ = open::that(url);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_directories_before_files_and_handles_missing_dir() {
        let tmp = std::env::temp_dir().join(format!(
            "rtl-term-rust-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("Alpha Dir")).unwrap();
        fs::create_dir_all(tmp.join("zeta")).unwrap();
        fs::write(tmp.join("main.c"), "int main(){}").unwrap();
        fs::write(tmp.join("گزارش.docx"), "doc").unwrap();

        let listing = list_directory(&tmp.to_string_lossy());
        assert!(listing.error.is_none());
        let names: Vec<(&str, bool)> = listing
            .entries
            .iter()
            .map(|e| (e.name.as_str(), e.is_directory))
            .collect();
        assert_eq!(
            names,
            vec![
                ("Alpha Dir", true),
                ("zeta", true),
                ("main.c", false),
                ("گزارش.docx", false),
            ]
        );
        let _ = fs::remove_dir_all(&tmp);

        let missing = list_directory("Z:\\definitely_missing_rtl_dir_99999");
        assert!(missing.error.is_some());
    }

    #[test]
    fn detects_external_extensions_and_formats_cd_commands() {
        assert!(is_external_app_extension("گزارش.DOCX"));
        assert!(is_external_app_extension("manual.pdf"));
        assert!(!is_external_app_extension("App.tsx"));
        assert_eq!(
            format_shell_cd_command("E:\\Project\\O'Neil", ShellProfileId::Powershell),
            "Set-Location -LiteralPath 'E:\\Project\\O''Neil'\r"
        );
        assert_eq!(
            format_shell_cd_command("E:\\My App", ShellProfileId::Cmd),
            "cd /d \"E:\\My App\"\r"
        );
    }

    #[test]
    fn expands_tilde_prefix_to_home_with_documents_fallback() {
        let tmp = std::env::temp_dir().join(format!(
            "rtl-term-tilde-rust-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        let home = tmp.join("home");
        let docs = tmp.join("Documents");
        fs::create_dir_all(home.join(".gemini").join("brain")).unwrap();
        fs::create_dir_all(docs.join("DocsOnly")).unwrap();

        assert_eq!(
            expand_tilde_path_with_dirs("~", &home, Some(&docs)),
            home.to_string_lossy()
        );
        assert_eq!(
            expand_tilde_path_with_dirs("~/", &home, Some(&docs)),
            home.to_string_lossy()
        );
        assert_eq!(
            expand_tilde_path_with_dirs("~/.gemini/brain", &home, Some(&docs)),
            home.join(".gemini").join("brain").to_string_lossy()
        );
        assert_eq!(
            expand_tilde_path_with_dirs("~/DocsOnly", &home, Some(&docs)),
            docs.join("DocsOnly").to_string_lossy()
        );
        assert_eq!(
            expand_tilde_path_with_dirs("~\\Projects\\app", &home, Some(&docs)),
            home.join("Projects").join("app").to_string_lossy()
        );
        assert_eq!(
            expand_tilde_path_with_dirs("~other/dir", &home, Some(&docs)),
            "~other/dir"
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
