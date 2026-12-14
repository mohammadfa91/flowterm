# RTL Terminal

A customizable **RTL/LTR & mixed Persian/English terminal** available as both a lightweight **standalone desktop app (Pure Rust + Tauri v2 + WebView2)** and a **VS Code extension (`.vsix`)**.

## Features

- **Native RTL/LTR & Auto Direction (`AUTO` / `RTL` / `LTR`)**: Automatically aligns Persian prose right-to-left (including mixed lines that begin with technical English terms) while locking box-drawing, code fences, tables, shell prompts, and CLI status output strictly LTR.
- **Proper Persian Shaping & Selectable System Fonts**: Renders via Chromium's HarfBuzz + ICU BiDi shaping with **Vazir** default (and bundled **Vazirmatn** fallback), plus font selectors populated from your OS's installed Persian and monospace fonts.
- **Smart BiDi Isolation (`<bdi dir="ltr">`)**: Protects URLs, Windows/POSIX file paths (`E:\Project\...`), dotted filenames, versions, flags (`LimitNOFILE=65536`), and multi-word English phrases (`Ubuntu 24.04 LTS`, `4 GB RAM`, `DirectAdmin / cPanel`) from scrambling inside RTL lines.
- **Toggleable Dual Input (`Ctrl+Shift+I`)**:
  - **Direct PTY Mode**: Forwards keystrokes, arrows, `Tab`, `Ctrl+C`, IME composition, and `PSReadLine` straight to the shell.
  - **RTL/LTR Composer Bar**: Multi-line editor with native RTL cursor movement, `Shift+Enter` newlines, bracketed paste, and prompt history (`Alt+Up/Down`).
- **Right-Hand Command & Runner Dock**: Scrollable quick-command sidebar with dark color presets, multi-line commands, inline edit/delete controls, and background **Runner** buttons that execute commands in dedicated popup terminals (with URL detection, Clear, Restart, Graceful Stop, and Force Kill).
- **File & Folder Explorer Popup**: Browse directories, preview paths, open files in VS Code / default OS apps, switch working directory, or open new terminal tabs cleanly.
- **Dynamic Tab Titles (`<process> - <Directory>`)**: Tracks foreground commands, OSC 0/2 titles, and OSC 7 / 9;9 working directory changes so tabs update automatically like VS Code's native terminal.
- **Modern Windows ConPTY (`conpty.dll` + `OpenConsole.exe`)**: Uses Windows Terminal's ConPTY runtime to avoid inbox `conhost.exe` Unicode/ZWNJ width drift and missing DEC `2026` sync frames.

## Download & Install

Grab the prebuilt binaries from the [Releases](https://github.com/mohammadfa91/rtl-terminal/releases) page:

- **Windows Desktop Installer:** `RTL-Terminal-0.1.0-x64-setup.exe`
- **Windows Portable Bundle:** `rtl-terminal-0.1.0-windows-x64-portable.zip` (extract all files together — keeps `conpty.dll` and `OpenConsole.exe` next to `rtl-terminal.exe`)
- **VS Code Extension:** `rtl-terminal-0.1.0.vsix`
  ```powershell
  code --install-extension rtl-terminal-0.1.0.vsix
  ```

## Keyboard Shortcuts

- `Ctrl+Shift+Alt+T` — Open New Editor Terminal Tab (VS Code)
- `Ctrl+Shift+D` — Cycle Direction (`AUTO` / `RTL` / `LTR`)
- `Ctrl+Shift+I` — Toggle Input Mode (`Direct PTY` / `Composer`)
- `Ctrl+F` — Search scrollback (Persian & English)
- `Ctrl+=` / `Ctrl+-` / `Ctrl+0` — Zoom font size

## Development & Building

```powershell
npm install
npm test
npm run typecheck

# Package VS Code extension (.vsix)
npm run package

# Run or build standalone Tauri desktop app (.exe / NSIS setup)
npm run tauri:dev
npm run tauri:build
```

## License

[MIT](LICENSE)
