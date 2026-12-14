use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn copy_conpty_runtime(out_dir: &Path) {
    let conpty_dir = Path::new("../node_modules/@lydell/node-pty-win32-x64/prebuilds/win32-x64/conpty");
    println!("cargo:rerun-if-changed=../node_modules/@lydell/node-pty-win32-x64/prebuilds/win32-x64/conpty/conpty.dll");
    println!("cargo:rerun-if-changed=../node_modules/@lydell/node-pty-win32-x64/prebuilds/win32-x64/conpty/OpenConsole.exe");

    // OUT_DIR is typically <target>/<profile>/build/<crate-hash>/out
    let Some(profile_dir) = out_dir.ancestors().nth(3).map(PathBuf::from) else {
        return;
    };
    let deps_dir = profile_dir.join("deps");

    for file_name in ["conpty.dll", "OpenConsole.exe"] {
        let src = conpty_dir.join(file_name);
        if !src.is_file() {
            continue;
        }
        let _ = fs::copy(&src, profile_dir.join(file_name));
        if deps_dir.is_dir() {
            let _ = fs::copy(&src, deps_dir.join(file_name));
        }
    }
}

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        if let Ok(out_dir) = env::var("OUT_DIR") {
            copy_conpty_runtime(Path::new(&out_dir));
        }
    }
    tauri_build::build();
}
