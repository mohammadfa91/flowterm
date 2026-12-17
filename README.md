# FlowTerm

**A customizable ConPTY desktop terminal (Rust + Tauri v2) and VS Code extension built for split-pane workflows, per-app auto-profiles, background task runners, and first-class multilingual / BiDi & RTL typography.**

![FlowTerm split panes with Per-App Auto-Profiles, Background Runners, BiDi text layout, and Toast notifications](docs/screenshots/hero-split-bidi.png)

---

## Why FlowTerm?

Most terminals treat layout, command workflows, and text direction as afterthoughts. **FlowTerm** combines a lightweight native Rust + Tauri v2 Windows desktop app and a companion VS Code extension—sharing one synchronized configuration (`~/.flowterm/config.json`)—with workflow superpowers built straight into the UI:

- **Split Panes & Multi-Tab Workspace** — Split any active terminal right (`◫`) or down (`⬓`) into nested horizontal/vertical panes with a draggable resize divider, live pane focus indicators, and independent per-pane overrides.
- **Per-App Auto-Profiles** — Automatically switch direction (`AUTO` / `RTL` / `LTR`), input mode (`Direct PTY` / `Composer`), BiDi token isolation, font families, font size, line height, and filtered Command Dock buttons based on the running foreground process (e.g. `agy`, `claude`, `python`, `ssh`) or working directory.
- **Programmable Command Dock & Background Runners** — Pin custom multi-line commands with a curated 15-color dark palette, drag-and-drop button reordering, and dedicated **Background Runner** tasks (`Dev Server`, watchers, builds) that blink while active, detect localhost URLs (`Open URL`), and open in an interactive popup console with Stop / Restart / Clear / Copy Logs / stdin controls.
- **Smart Notifications & Toast Alerts** — Non-intrusive in-app toasts plus native Windows desktop/VS Code notifications when long-running commands finish or background runners publish a dev-server URL or exit.
- **Interactive File Explorer & Path Links** — Click any path segment (including `~/` Home & Documents resolution) or click **Folder** to browse directories, `cd Here`, open a new tab here, insert paths, or drag-and-drop files/folders directly into the active terminal at the cursor position.
- **First-Class BiDi & RTL/LTR Engine** — Native Persian/Arabic **Vazirmatn / Vazir** rendering paired cleanly with **Bahnschrift Light Condensed** (or any installed system font), per-line direction detection (keeping English-first lines cleanly LTR), and BiDi isolation for paths, CLI flags, code snippets, and URLs.

---

## Feature Tour

### Per-App Auto-Profiles & Synchronized Settings

Define rules matching process names (`agy, agy.cmd`, `python, pytest, uvicorn`, `ssh, wsl, bash`) or folder filters, export/import profiles as JSON, and share settings seamlessly between **FlowTerm Desktop** and **FlowTerm for VS Code** via `~/.flowterm/config.json` *(existing `~/.rtl-terminal/config.json` configurations migrate automatically)*.

![FlowTerm Per-App Auto-Profiles modal](docs/screenshots/app-profiles.png)

### Background Runner Console Popup

Runners stay out of your main shell tab while streaming colorized ConPTY output in the background. Click any active runner in the right dock to inspect logs, open detected URLs (`http://localhost:...`), send interactive input, restart, or terminate the process.

![FlowTerm Background Runner popup](docs/screenshots/runner-popup.png)

### Built-In File Explorer & RTL/LTR Composer

Browse files with breadcrumbs, filter entries, jump directories cleanly (`~/` resolves both Home and Documents paths), or toggle the **RTL/LTR Composer** bar for multi-line prompt drafting with command history (`Alt+↑` / `Alt+↓`).

![FlowTerm File Explorer and RTL/LTR Composer](docs/screenshots/explorer-composer.png)

---

## Installation

Download the latest release assets from [GitHub Releases](https://github.com/mohammadfa91/flowterm/releases):

| Platform / Host | Artifact | Notes |
| --- | --- | --- |
| **Windows Desktop (Installer)** | `FlowTerm_0.1.0_x64-setup.exe` | NSIS installer; adds **Open FlowTerm here** to the Windows Explorer folder context menu |
| **Windows Desktop (Portable)** | `flowterm-0.1.0-windows-x64-portable.zip` | Extract and run `flowterm.exe` directly (`conpty.dll` and `OpenConsole.exe` bundled) |
| **VS Code Extension** | `flowterm-0.1.0.vsix` | Install via `code --install-extension flowterm-0.1.0.vsix` or VS Code **Extensions: Install from VSIX...** |

### VS Code Integration

Open terminals from the **FlowTerm** sidebar icon in the Activity Bar:
- **Open New Terminal (Main Window)** — opens FlowTerm as a full editor tab.
- **Open New Terminal (Bottom Panel)** — opens FlowTerm in the integrated bottom panel.
- Switch active terminals back and forth between the main editor area and bottom panel directly from the tab bar.

---

## Shortcuts & Mouse Ergonomics

| Action | Shortcut / Gesture |
| --- | --- |
| Cycle Text Direction (`AUTO` / `RTL` / `LTR`) | `Ctrl+Shift+D` |
| Toggle Direct PTY vs. Composer Input | `Ctrl+Shift+I` |
| Insert Newline without Submitting | `Shift+Enter` (Direct PTY & Composer) |
| Copy Selected Text or Send Interrupt (`^C`) | `Ctrl+C` (context-aware selection check) |
| Copy Selection / Paste at Cursor | Right-click (selection copies; empty cursor pastes) |
| Drag & Drop Paths | Drop files or folders anywhere onto the terminal to insert quoted paths |

---

## Development

### Prerequisites

- **Node.js** 20+ and **npm**
- **Rust toolchain** (`cargo`, `rustc`) for building the Tauri v2 desktop host and ConPTY backend on Windows
- **Tauri CLI** (`npm install` installs workspace dependencies including `@tauri-apps/cli`)

### Commands

```powershell
# Install dependencies
npm install

# Type-check TypeScript sources (extension + webview)
npm run typecheck

# Run Vitest unit & integration suites
npm test

# Build VS Code extension bundles (extension + webview)
npm run build

# Package VS Code extension (.vsix)
npm run package

# Run Rust backend tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build standalone Windows desktop binary + NSIS installer
npm run tauri:build
```

---

## Architecture Overview

- `src/shared/` — BiDi segmentation/isolation engine, shared protocol types, custom dock helpers, drag-and-drop path quoting, tab title parser, and Auto-Profile matching logic.
- `src/webview/` — React terminal UI: split-pane tree layout, per-line RTL/LTR virtualized viewport (`TerminalLineView`, `TerminalPaneView`), Command & Runner dock, App Profiles modal, File Explorer modal, Composer, and dual VS Code / Tauri transport bridge.
- `src/extension/` — VS Code extension host, ConPTY manager (`node-pty` / portable-pty IPC), synchronized config (`~/.flowterm/config.json`), directory browser, system font enumerator, and sidebar launcher view.
- `src-tauri/` — Native Rust + Tauri v2 desktop host using `portable-pty` (ConPTY on Windows), `vt100` ANSI parser, background runners, Windows toast notifications, and frameless custom window chrome.

## License

MIT
