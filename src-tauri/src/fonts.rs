use std::collections::BTreeSet;
use std::process::Command;
use std::sync::OnceLock;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static CACHED_FONTS: OnceLock<Vec<String>> = OnceLock::new();

fn query_os_fonts() -> Vec<String> {
    #[cfg(windows)]
    {
        let script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name";
        if let Ok(out) = Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                return text
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect();
            }
        }
    }

    #[cfg(not(windows))]
    {
        if let Ok(out) = Command::new("fc-list").args([":", "family"]).output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let mut list = Vec::new();
                for line in text.lines() {
                    for part in line.split(',') {
                        let clean = part.trim();
                        if !clean.is_empty() {
                            list.push(clean.to_string());
                        }
                    }
                }
                return list;
            }
        }
    }

    vec![
        "Vazir".to_string(),
        "Vazirmatn".to_string(),
        "Tahoma".to_string(),
        "Cascadia Code".to_string(),
        "Consolas".to_string(),
        "JetBrains Mono".to_string(),
        "Courier New".to_string(),
        "Segoe UI".to_string(),
    ]
}

pub fn get_installed_fonts() -> Vec<String> {
    CACHED_FONTS
        .get_or_init(|| {
            let mut set = BTreeSet::new();
            set.insert("Vazirmatn".to_string());
            for name in query_os_fonts() {
                set.insert(name);
            }
            set.into_iter().collect()
        })
        .clone()
}
