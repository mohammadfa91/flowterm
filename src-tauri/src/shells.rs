use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};

use crate::protocol::{ShellProfileId, ShellProfileInfo};

#[derive(Debug, Clone)]
pub struct ResolvedShellLaunch {
    pub profile: ShellProfileInfo,
    pub args: Vec<String>,
    pub env_overrides: HashMap<String, String>,
}

fn find_executable_on_path(names: &[&str]) -> Option<String> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    None
}

fn first_existing_file(paths: &[PathBuf]) -> Option<String> {
    for p in paths {
        if p.is_file() {
            return Some(p.to_string_lossy().into_owned());
        }
    }
    None
}

pub fn discover_shell_profiles() -> Vec<ShellProfileInfo> {
    if cfg!(windows) {
        let system_root = env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let program_files =
            env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".to_string());
        let program_files_x86 = env::var("ProgramFiles(x86)")
            .unwrap_or_else(|_| "C:\\Program Files (x86)".to_string());

        let pwsh = find_executable_on_path(&["pwsh.exe"]).or_else(|| {
            first_existing_file(&[
                Path::new(&program_files).join("PowerShell\\7\\pwsh.exe"),
                Path::new(&program_files).join("PowerShell\\7-preview\\pwsh.exe"),
            ])
        });

        let powershell = find_executable_on_path(&["powershell.exe"]).or_else(|| {
            first_existing_file(&[
                Path::new(&system_root).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe"),
            ])
        });

        let cmd = find_executable_on_path(&["cmd.exe"])
            .or_else(|| first_existing_file(&[Path::new(&system_root).join("System32\\cmd.exe")]));

        let wsl = find_executable_on_path(&["wsl.exe"])
            .or_else(|| first_existing_file(&[Path::new(&system_root).join("System32\\wsl.exe")]));

        let gitbash = first_existing_file(&[
            Path::new(&program_files).join("Git\\bin\\bash.exe"),
            Path::new(&program_files_x86).join("Git\\bin\\bash.exe"),
        ]);

        return vec![
            ShellProfileInfo {
                id: ShellProfileId::Pwsh,
                label: "PowerShell 7".to_string(),
                executable: pwsh.clone().unwrap_or_else(|| "pwsh.exe".to_string()),
                available: pwsh.is_some(),
            },
            ShellProfileInfo {
                id: ShellProfileId::Powershell,
                label: "Windows PowerShell".to_string(),
                executable: powershell
                    .clone()
                    .unwrap_or_else(|| "powershell.exe".to_string()),
                available: powershell.is_some(),
            },
            ShellProfileInfo {
                id: ShellProfileId::Cmd,
                label: "Command Prompt".to_string(),
                executable: cmd.clone().unwrap_or_else(|| "cmd.exe".to_string()),
                available: cmd.is_some(),
            },
            ShellProfileInfo {
                id: ShellProfileId::Wsl,
                label: "WSL".to_string(),
                executable: wsl.clone().unwrap_or_else(|| "wsl.exe".to_string()),
                available: wsl.is_some(),
            },
            ShellProfileInfo {
                id: ShellProfileId::Gitbash,
                label: "Git Bash".to_string(),
                executable: gitbash.clone().unwrap_or_else(|| "bash.exe".to_string()),
                available: gitbash.is_some(),
            },
        ];
    }

    let zsh = find_executable_on_path(&["zsh"])
        .or_else(|| first_existing_file(&[PathBuf::from("/bin/zsh"), PathBuf::from("/usr/bin/zsh")]));
    let bash = find_executable_on_path(&["bash"]).or_else(|| {
        first_existing_file(&[PathBuf::from("/bin/bash"), PathBuf::from("/usr/bin/bash")])
    });
    let pwsh = find_executable_on_path(&["pwsh"]).or_else(|| {
        first_existing_file(&[
            PathBuf::from("/usr/local/bin/pwsh"),
            PathBuf::from("/usr/bin/pwsh"),
        ])
    });

    vec![
        ShellProfileInfo {
            id: ShellProfileId::Zsh,
            label: "Zsh".to_string(),
            executable: zsh.clone().unwrap_or_else(|| "/bin/zsh".to_string()),
            available: zsh.is_some(),
        },
        ShellProfileInfo {
            id: ShellProfileId::Bash,
            label: "Bash".to_string(),
            executable: bash.clone().unwrap_or_else(|| "/bin/bash".to_string()),
            available: bash.is_some(),
        },
        ShellProfileInfo {
            id: ShellProfileId::Pwsh,
            label: "PowerShell".to_string(),
            executable: pwsh.clone().unwrap_or_else(|| "pwsh".to_string()),
            available: pwsh.is_some(),
        },
    ]
}

fn select_shell_profile(
    requested_id: ShellProfileId,
    force_utf8_on_windows: bool,
) -> (ShellProfileInfo, HashMap<String, String>) {
    let profiles = discover_shell_profiles();
    let available: Vec<ShellProfileInfo> =
        profiles.iter().filter(|p| p.available).cloned().collect();

    let mut chosen = if requested_id != ShellProfileId::Auto {
        available.iter().find(|p| p.id == requested_id).cloned()
    } else {
        None
    };

    if chosen.is_none() {
        if cfg!(windows) {
            chosen = available
                .iter()
                .find(|p| p.id == ShellProfileId::Pwsh)
                .or_else(|| {
                    available
                        .iter()
                        .find(|p| p.id == ShellProfileId::Powershell)
                })
                .or_else(|| available.iter().find(|p| p.id == ShellProfileId::Cmd))
                .cloned()
                .or_else(|| profiles.get(1).cloned())
                .or_else(|| profiles.first().cloned());
        } else {
            let env_shell = env::var("SHELL").unwrap_or_default();
            chosen = available
                .iter()
                .find(|p| {
                    let suffix = match p.id {
                        ShellProfileId::Zsh => "zsh",
                        ShellProfileId::Bash => "bash",
                        ShellProfileId::Pwsh => "pwsh",
                        _ => "",
                    };
                    !suffix.is_empty() && env_shell.ends_with(suffix)
                })
                .cloned()
                .or_else(|| available.first().cloned())
                .or_else(|| profiles.first().cloned());
        }
    }

    let profile = chosen.unwrap_or(ShellProfileInfo {
        id: ShellProfileId::Powershell,
        label: "Shell".to_string(),
        executable: if cfg!(windows) {
            "powershell.exe".to_string()
        } else {
            "/bin/sh".to_string()
        },
        available: true,
    });

    let mut env_overrides = HashMap::new();
    env_overrides.insert("TERM".to_string(), "xterm-256color".to_string());
    env_overrides.insert("COLORTERM".to_string(), "truecolor".to_string());

    if cfg!(windows) && force_utf8_on_windows {
        env_overrides.insert("PYTHONUTF8".to_string(), "1".to_string());
        env_overrides.insert("PYTHONIOENCODING".to_string(), "utf-8".to_string());
        if env::var_os("LANG").is_none() {
            env_overrides.insert("LANG".to_string(), "en_US.UTF-8".to_string());
        }
    }

    (profile, env_overrides)
}

pub fn resolve_shell_launch(
    requested_id: ShellProfileId,
    force_utf8_on_windows: bool,
) -> ResolvedShellLaunch {
    let (profile, env_overrides) = select_shell_profile(requested_id, force_utf8_on_windows);
    let mut args = Vec::new();

    match profile.id {
        ShellProfileId::Pwsh | ShellProfileId::Powershell => {
            args.push("-NoLogo".to_string());
            if cfg!(windows) && force_utf8_on_windows {
                args.push("-NoExit".to_string());
                args.push("-Command".to_string());
                args.push(
                    "[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false); if (Get-Command chcp.com -ErrorAction SilentlyContinue) { chcp.com 65001 | Out-Null }"
                        .to_string(),
                );
            }
        }
        ShellProfileId::Gitbash | ShellProfileId::Bash | ShellProfileId::Zsh => {
            args.push("-i".to_string());
        }
        _ => {}
    }

    ResolvedShellLaunch {
        profile,
        args,
        env_overrides,
    }
}

pub fn resolve_runner_launch(
    requested_id: ShellProfileId,
    command: &str,
    force_utf8_on_windows: bool,
) -> ResolvedShellLaunch {
    let (profile, env_overrides) = select_shell_profile(requested_id, force_utf8_on_windows);
    let normalized = command.replace("\r\n", "\n");
    let mut args = Vec::new();

    match profile.id {
        ShellProfileId::Pwsh | ShellProfileId::Powershell => {
            let utf8_prefix = if cfg!(windows) && force_utf8_on_windows {
                "[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false); if (Get-Command chcp.com -ErrorAction SilentlyContinue) { chcp.com 65001 | Out-Null }; "
            } else {
                ""
            };
            args.push("-NoLogo".to_string());
            args.push("-Command".to_string());
            args.push(format!(
                "{}{}\n$rtlExit = if ($null -ne $LASTEXITCODE) {{ $LASTEXITCODE }} elseif ($?) {{ 0 }} else {{ 1 }}\nexit $rtlExit",
                utf8_prefix, normalized
            ));
        }
        ShellProfileId::Cmd => {
            let joined = normalized
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join(" & ");
            args.push("/d".to_string());
            args.push("/c".to_string());
            args.push(joined);
        }
        _ => {
            args.push("-c".to_string());
            args.push(normalized);
        }
    }

    ResolvedShellLaunch {
        profile,
        args,
        env_overrides,
    }
}
