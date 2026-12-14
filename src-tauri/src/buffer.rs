use crate::protocol::{RenderedLine, StyledSpan};

const SYNC_BEGIN: &str = "\x1b[?2026h";
const SYNC_END: &str = "\x1b[?2026l";
const MAX_CARRY: usize = 7;

const ANSI_16_CSS_VARS: [&str; 16] = [
    "var(--vscode-terminal-ansiBlack, #000000)",
    "var(--vscode-terminal-ansiRed, #cd3131)",
    "var(--vscode-terminal-ansiGreen, #0dbc79)",
    "var(--vscode-terminal-ansiYellow, #e5e510)",
    "var(--vscode-terminal-ansiBlue, #2472c8)",
    "var(--vscode-terminal-ansiMagenta, #bc3fbc)",
    "var(--vscode-terminal-ansiCyan, #11a8cd)",
    "var(--vscode-terminal-ansiWhite, #e5e5e5)",
    "var(--vscode-terminal-ansiBrightBlack, #666666)",
    "var(--vscode-terminal-ansiBrightRed, #f14c4c)",
    "var(--vscode-terminal-ansiBrightGreen, #23d18b)",
    "var(--vscode-terminal-ansiBrightYellow, #f5f543)",
    "var(--vscode-terminal-ansiBrightBlue, #3b8eea)",
    "var(--vscode-terminal-ansiBrightMagenta, #d670d6)",
    "var(--vscode-terminal-ansiBrightCyan, #29b8db)",
    "var(--vscode-terminal-ansiBrightWhite, #e5e5e5)",
];

#[derive(Debug, Clone, Copy)]
pub struct SyncOutputState {
    pub active: bool,
    pub saw_end: bool,
}

pub fn update_sync_output_state(
    current_active: bool,
    chunk: &str,
    carry: &mut String,
) -> SyncOutputState {
    let mut combined = String::with_capacity(carry.len() + chunk.len());
    combined.push_str(carry);
    combined.push_str(chunk);

    let last_begin = combined.rfind(SYNC_BEGIN);
    let last_end = combined.rfind(SYNC_END);

    let (active, saw_end) = match (last_begin, last_end) {
        (Some(b), Some(e)) => (b > e, e > b),
        (Some(_), None) => (true, false),
        (None, Some(_)) => (false, true),
        (None, None) => (current_active, false),
    };

    carry.clear();
    if combined.len() > MAX_CARRY {
        let mut start = combined.len() - MAX_CARRY;
        while !combined.is_char_boundary(start) {
            start += 1;
        }
        carry.push_str(&combined[start..]);
    } else {
        carry.push_str(&combined);
    }

    SyncOutputState { active, saw_end }
}

fn color_to_css(color: vt100::Color) -> Option<String> {
    match color {
        vt100::Color::Default => None,
        vt100::Color::Idx(idx) => {
            if idx < 16 {
                Some(ANSI_16_CSS_VARS[idx as usize].to_string())
            } else if idx <= 231 {
                let n = idx - 16;
                let b = n % 6;
                let g = (n / 6) % 6;
                let r = n / 36;
                const MAP: [u8; 6] = [0, 95, 135, 175, 215, 255];
                Some(format!(
                    "rgb({}, {}, {})",
                    MAP[r as usize], MAP[g as usize], MAP[b as usize]
                ))
            } else {
                let gray = 8 + (idx - 232) * 10;
                Some(format!("rgb({}, {}, {})", gray, gray, gray))
            }
        }
        vt100::Color::Rgb(r, g, b) => Some(format!("rgb({}, {}, {})", r, g, b)),
    }
}

fn same_style(a: &StyledSpan, b: &StyledSpan) -> bool {
    a.fg == b.fg
        && a.bg == b.bg
        && a.bold == b.bold
        && a.dim == b.dim
        && a.italic == b.italic
        && a.underline == b.underline
        && a.strikethrough == b.strikethrough
        && a.inverse == b.inverse
}

fn merge_spans(spans: Vec<StyledSpan>) -> Vec<StyledSpan> {
    let mut out: Vec<StyledSpan> = Vec::new();
    for s in spans {
        if s.text.is_empty() {
            continue;
        }
        if let Some(prev) = out.last_mut() {
            if same_style(prev, &s) {
                prev.text.push_str(&s.text);
                continue;
            }
        }
        out.push(s);
    }
    out
}

fn read_screen_row(screen: &vt100::Screen, row: u16, cols: u16, trim_right: bool) -> Vec<StyledSpan> {
    let mut raw = Vec::new();
    let mut last_non_empty = 0usize;

    for col in 0..cols {
        let Some(cell) = screen.cell(row, col) else {
            continue;
        };
        if cell.is_wide_continuation() {
            continue;
        }
        let ch = if cell.has_contents() {
            cell.contents().to_string()
        } else {
            " ".to_string()
        };
        let fg = color_to_css(cell.fgcolor());
        let bg = color_to_css(cell.bgcolor());
        let inverse = if cell.inverse() { Some(true) } else { None };
        let has_bg = bg.is_some() || inverse.is_some();

        let span = StyledSpan {
            text: ch,
            fg,
            bg,
            bold: if cell.bold() { Some(true) } else { None },
            dim: None,
            italic: if cell.italic() { Some(true) } else { None },
            underline: if cell.underline() { Some(true) } else { None },
            strikethrough: None,
            inverse,
        };
        let is_blank_space = span.text == " " && !has_bg;
        raw.push(span);
        if !is_blank_space {
            last_non_empty = raw.len();
        }
    }

    if trim_right {
        raw.truncate(last_non_empty);
    }
    merge_spans(raw)
}

#[derive(Debug, Clone)]
struct PhysicalRow {
    spans: Vec<StyledSpan>,
    char_len: usize,
    wrapped: bool,
    plain_text: String,
}

impl PhysicalRow {
    fn from_screen(screen: &vt100::Screen, row: u16, cols: u16) -> Self {
        let spans = read_screen_row(screen, row, cols, false);
        let plain_text: String = spans.iter().map(|s| s.text.as_str()).collect();
        let char_len = plain_text.chars().count();
        Self {
            spans,
            char_len,
            wrapped: screen.row_wrapped(row),
            plain_text,
        }
    }
}

fn trim_trailing_default_spaces(spans: Vec<StyledSpan>) -> Vec<StyledSpan> {
    let mut out = spans;
    while let Some(last) = out.last_mut() {
        let has_bg = last.bg.is_some() || last.inverse.is_some();
        if has_bg {
            break;
        }
        let trimmed = last.text.trim_end_matches(' ');
        if trimmed.is_empty() {
            out.pop();
        } else {
            if trimmed.len() != last.text.len() {
                last.text = trimmed.to_string();
            }
            break;
        }
    }
    out
}

pub struct BufferUpdateResult {
    pub newly_committed: Vec<RenderedLine>,
    pub viewport_lines: Vec<RenderedLine>,
    pub cursor_x: u16,
    pub cursor_y: u16,
    pub cursor_visible: bool,
    pub bracketed_paste_mode: bool,
    pub is_alternate_screen: bool,
    pub cols: u16,
    pub rows: u16,
    pub needs_snapshot: bool,
}

pub struct BufferSnapshotResult {
    pub committed_lines: Vec<RenderedLine>,
    pub viewport_lines: Vec<RenderedLine>,
    pub cursor_x: u16,
    pub cursor_y: u16,
    pub cursor_visible: bool,
    pub bracketed_paste_mode: bool,
    pub is_alternate_screen: bool,
    pub cols: u16,
    pub rows: u16,
}

pub struct TerminalBufferEngine {
    parser: vt100::Parser,
    max_scrollback: usize,
    next_line_id: i64,
    committed_lines: Vec<RenderedLine>,
    committed_physical_end: usize,
}

impl TerminalBufferEngine {
    pub fn new(cols: u16, rows: u16, scrollback_lines: usize) -> Self {
        let max_scrollback = scrollback_lines.max(500);
        let parser = vt100::Parser::new(rows.max(1), cols.max(2), max_scrollback);
        Self {
            parser,
            max_scrollback,
            next_line_id: 1,
            committed_lines: Vec::new(),
            committed_physical_end: 0,
        }
    }

    pub fn cols(&self) -> u16 {
        self.parser.screen().size().1
    }

    pub fn rows(&self) -> u16 {
        self.parser.screen().size().0
    }

    pub fn cursor_position(&self) -> (u16, u16) {
        self.parser.screen().cursor_position()
    }

    pub fn collect_current_update(&mut self) -> BufferUpdateResult {
        self.collect_update()
    }

    pub fn committed_lines_clone(&self) -> Vec<RenderedLine> {
        self.committed_lines.clone()
    }

    pub fn title(&self) -> String {
        self.parser.screen().title().to_string()
    }

    pub fn write(&mut self, bytes: &[u8]) -> BufferUpdateResult {
        self.parser.process(bytes);
        self.collect_update()
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> BufferUpdateResult {
        self.parser.set_size(rows.max(1), cols.max(2));
        self.committed_lines.clear();
        self.committed_physical_end = 0;
        let mut upd = self.collect_update();
        upd.needs_snapshot = true;
        upd
    }

    pub fn clear(&mut self) {
        let (rows, cols) = self.parser.screen().size();
        self.parser = vt100::Parser::new(rows, cols, self.max_scrollback);
        self.committed_lines.clear();
        self.committed_physical_end = 0;
    }

    pub fn get_snapshot(&mut self) -> BufferSnapshotResult {
        let update = self.collect_update();
        BufferSnapshotResult {
            committed_lines: self.committed_lines.clone(),
            viewport_lines: update.viewport_lines,
            cursor_x: update.cursor_x,
            cursor_y: update.cursor_y,
            cursor_visible: update.cursor_visible,
            bracketed_paste_mode: update.bracketed_paste_mode,
            is_alternate_screen: update.is_alternate_screen,
            cols: update.cols,
            rows: update.rows,
        }
    }

    fn collect_update(&mut self) -> BufferUpdateResult {
        self.parser.set_scrollback(0);
        let (rows, cols) = self.parser.screen().size();
        let (cursor_y_raw, cursor_x_raw) = self.parser.screen().cursor_position();
        let cursor_visible = !self.parser.screen().hide_cursor();
        let bracketed_paste_mode = self.parser.screen().bracketed_paste();
        let is_alternate_screen = self.parser.screen().alternate_screen();

        if is_alternate_screen {
            let mut alt_rows = Vec::with_capacity(rows as usize);
            let screen = self.parser.screen();
            for y in 0..rows {
                let spans = read_screen_row(screen, y, cols, true);
                let text: String = spans.iter().map(|s| s.text.as_str()).collect();
                alt_rows.push(RenderedLine {
                    id: (y as i64) + 1,
                    text,
                    spans,
                });
            }
            return BufferUpdateResult {
                newly_committed: Vec::new(),
                viewport_lines: alt_rows,
                cursor_x: cursor_x_raw,
                cursor_y: cursor_y_raw,
                cursor_visible,
                bracketed_paste_mode,
                is_alternate_screen: true,
                cols,
                rows,
                needs_snapshot: false,
            };
        }

        // Determine actual scrollback line count above the active viewport.
        self.parser.set_scrollback(usize::MAX);
        let scrollback_len = self.parser.screen().scrollback();

        let mut needs_snapshot = false;
        if self.committed_physical_end > scrollback_len
            || (scrollback_len >= self.max_scrollback
                && self.committed_physical_end >= self.max_scrollback)
        {
            self.committed_lines.clear();
            self.committed_physical_end = 0;
            needs_snapshot = true;
        }

        let start_read = self.committed_physical_end;
        let total_rows = scrollback_len + rows as usize;
        let mut phys_rows: Vec<PhysicalRow> = Vec::with_capacity(total_rows.saturating_sub(start_read));

        // Read contiguous physical rows from `start_read .. total_rows`.
        let mut cursor = start_read;
        while cursor < scrollback_len {
            let offset = scrollback_len - cursor;
            self.parser.set_scrollback(offset);
            let take = (scrollback_len - cursor).min(rows as usize);
            let screen = self.parser.screen();
            for r in 0..take {
                phys_rows.push(PhysicalRow::from_screen(screen, r as u16, cols));
            }
            cursor += take;
        }

        // Restore active viewport at bottom (scrollback = 0).
        self.parser.set_scrollback(0);
        {
            let screen = self.parser.screen();
            for r in 0..rows {
                phys_rows.push(PhysicalRow::from_screen(screen, r, cols));
            }
        }

        let viewport_start_local = scrollback_len - start_read;
        let mut newly_committed = Vec::new();
        let mut local_idx = 0usize;

        while local_idx < viewport_start_local {
            let mut end_idx = local_idx;
            while end_idx + 1 < phys_rows.len() && phys_rows[end_idx].wrapped {
                end_idx += 1;
            }
            if end_idx < viewport_start_local {
                let rendered = self.build_paragraph(&phys_rows[local_idx..=end_idx], true, 0);
                newly_committed.push(rendered.clone());
                self.committed_lines.push(rendered);
                if self.committed_lines.len() > self.max_scrollback {
                    self.committed_lines.remove(0);
                }
                local_idx = end_idx + 1;
            } else {
                break;
            }
        }

        self.committed_physical_end = start_read + local_idx;

        let cursor_abs_local = viewport_start_local + cursor_y_raw as usize;
        let mut last_visible_local = cursor_abs_local.min(phys_rows.len().saturating_sub(1));
        for y in (cursor_abs_local + 1..phys_rows.len()).rev() {
            if !phys_rows[y].plain_text.trim_end().is_empty() {
                last_visible_local = y;
                break;
            }
        }

        let mut viewport_lines = Vec::new();
        let mut mapped_cursor_y = 0u16;
        let mut mapped_cursor_x = cursor_x_raw;
        let mut v_idx = local_idx;
        let mut synthetic_id: i64 = -1;

        while v_idx <= last_visible_local && v_idx < phys_rows.len() {
            let mut end_idx = v_idx;
            while end_idx + 1 < phys_rows.len() && phys_rows[end_idx].wrapped {
                end_idx += 1;
            }
            if cursor_abs_local >= v_idx && cursor_abs_local <= end_idx {
                mapped_cursor_y = viewport_lines.len() as u16;
                let mut offset = 0usize;
                for r in v_idx..cursor_abs_local {
                    offset += phys_rows[r].char_len;
                }
                mapped_cursor_x = (offset + cursor_x_raw as usize) as u16;
            }
            let rendered = self.build_paragraph(&phys_rows[v_idx..=end_idx], false, synthetic_id);
            synthetic_id -= 1;
            viewport_lines.push(rendered);
            v_idx = end_idx + 1;
        }

        BufferUpdateResult {
            newly_committed,
            viewport_lines,
            cursor_x: mapped_cursor_x,
            cursor_y: mapped_cursor_y,
            cursor_visible,
            bracketed_paste_mode,
            is_alternate_screen: false,
            cols,
            rows,
            needs_snapshot,
        }
    }

    fn build_paragraph(
        &mut self,
        rows: &[PhysicalRow],
        assign_persistent_id: bool,
        fallback_id: i64,
    ) -> RenderedLine {
        let mut all_spans = Vec::new();
        for (i, r) in rows.iter().enumerate() {
            if i + 1 == rows.len() {
                all_spans.extend(trim_trailing_default_spaces(r.spans.clone()));
            } else {
                all_spans.extend(r.spans.clone());
            }
        }
        let merged = merge_spans(all_spans);
        let text: String = merged.iter().map(|s| s.text.as_str()).collect();
        let id = if assign_persistent_id {
            let cur = self.next_line_id;
            self.next_line_id += 1;
            cur
        } else {
            fallback_id
        };
        RenderedLine {
            id,
            text,
            spans: merged,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unwraps_persian_paragraphs_and_tracks_cursor_visibility() {
        let mut eng = TerminalBufferEngine::new(30, 6, 500);
        let sentence = "این یک جمله طولانی فارسی است که باید بازگردانی شود";
        let res = eng.write(format!("{}\r\n", sentence).as_bytes());
        let joined: String = res
            .viewport_lines
            .iter()
            .map(|l| l.text.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(joined.contains(sentence));
        assert!(res.cursor_visible);

        let hidden = eng.write(b"\x1b[?25lMenu");
        assert!(!hidden.cursor_visible);
        let shown = eng.write(b"\x1b[?25h");
        assert!(shown.cursor_visible);
    }

    #[test]
    fn tracks_dec_sync_output_across_split_chunks() {
        let mut carry = String::new();
        let s1 = update_sync_output_state(false, "abc\x1b[?202", &mut carry);
        assert!(!s1.active);
        let s2 = update_sync_output_state(s1.active, "6hframe", &mut carry);
        assert!(s2.active);
        assert!(!s2.saw_end);
        let s3 = update_sync_output_state(s2.active, "end\x1b[?202", &mut carry);
        assert!(s3.active);
        let s4 = update_sync_output_state(s3.active, "6l", &mut carry);
        assert!(!s4.active);
        assert!(s4.saw_end);
    }

    #[test]
    fn tracks_alternate_screen_and_scrollback_commits() {
        let mut eng = TerminalBufferEngine::new(80, 4, 500);
        let res = eng.write(b"line1\r\nline2\r\nline3\r\nline4\r\nline5\r\n");
        let committed: Vec<&str> = res.newly_committed.iter().map(|l| l.text.as_str()).collect();
        assert_eq!(committed, vec!["line1", "line2"]);

        let alt = eng.write(b"\x1b[?1049hVim");
        assert!(alt.is_alternate_screen);
        assert_eq!(alt.viewport_lines[0].text, "Vim");

        let back = eng.write(b"\x1b[?1049l");
        assert!(!back.is_alternate_screen);
    }

    #[test]
    fn avoids_duplicate_lines_when_resizing_tall_short_tall() {
        let mut eng = TerminalBufferEngine::new(80, 10, 500);
        let payload: String = (1..=12).map(|i| format!("row-{}\r\n", i)).collect();
        eng.write(payload.as_bytes());

        let shrink = eng.resize(80, 4);
        assert!(shrink.needs_snapshot);

        let grow = eng.resize(80, 12);
        assert!(grow.needs_snapshot);

        let snap = eng.get_snapshot();
        let all_non_empty: Vec<String> = snap
            .committed_lines
            .iter()
            .chain(snap.viewport_lines.iter())
            .map(|l| l.text.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let mut dedup = all_non_empty.clone();
        dedup.sort();
        dedup.dedup();
        assert_eq!(all_non_empty.len(), dedup.len());
    }
}
