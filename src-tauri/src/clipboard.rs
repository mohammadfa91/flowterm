#[cfg(windows)]
use std::ffi::c_void;
#[cfg(windows)]
use std::ptr;
#[cfg(windows)]
use std::time::Duration;

fn encode_utf16_nul(text: &str) -> Vec<u16> {
    let mut units: Vec<u16> = text.encode_utf16().collect();
    units.push(0);
    units
}

fn decode_utf16_nul_terminated(buf: &[u16]) -> String {
    let end = buf.iter().position(|&unit| unit == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

#[cfg(windows)]
mod win {
    use super::*;

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(h_wnd_new_owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn GetClipboardData(u_format: u32) -> *mut c_void;
        fn SetClipboardData(u_format: u32, h_mem: *mut c_void) -> *mut c_void;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> *mut c_void;
        fn GlobalLock(h_mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h_mem: *mut c_void) -> i32;
        fn GlobalFree(h_mem: *mut c_void) -> *mut c_void;
        fn GlobalSize(h_mem: *mut c_void) -> usize;
    }

    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }

    fn open_clipboard_with_retry() -> Result<ClipboardGuard, String> {
        for attempt in 0..5 {
            let opened = unsafe { OpenClipboard(ptr::null_mut()) };
            if opened != 0 {
                return Ok(ClipboardGuard);
            }
            if attempt < 4 {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        Err("Failed to open clipboard".to_string())
    }

    pub fn read_text() -> Result<String, String> {
        let _guard = open_clipboard_with_retry()?;

        if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT) } == 0 {
            return Ok(String::new());
        }

        let handle = unsafe { GetClipboardData(CF_UNICODETEXT) };
        if handle.is_null() {
            return Ok(String::new());
        }

        let byte_len = unsafe { GlobalSize(handle) };
        let max_units = byte_len / std::mem::size_of::<u16>();
        if max_units == 0 {
            return Ok(String::new());
        }

        let locked = unsafe { GlobalLock(handle) } as *const u16;
        if locked.is_null() {
            return Err("GlobalLock failed".to_string());
        }

        let slice = unsafe { std::slice::from_raw_parts(locked, max_units) };
        let text = decode_utf16_nul_terminated(slice);
        unsafe {
            GlobalUnlock(handle);
        }
        Ok(text)
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let units = encode_utf16_nul(text);
        let bytes = units.len() * std::mem::size_of::<u16>();

        let hmem = unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes) };
        if hmem.is_null() {
            return Err("GlobalAlloc failed".to_string());
        }

        let dst = unsafe { GlobalLock(hmem) } as *mut u16;
        if dst.is_null() {
            unsafe {
                GlobalFree(hmem);
            }
            return Err("GlobalLock failed".to_string());
        }

        unsafe {
            ptr::copy_nonoverlapping(units.as_ptr(), dst, units.len());
            GlobalUnlock(hmem);
        }

        let _guard = match open_clipboard_with_retry() {
            Ok(guard) => guard,
            Err(err) => {
                unsafe {
                    GlobalFree(hmem);
                }
                return Err(err);
            }
        };

        if unsafe { EmptyClipboard() } == 0 {
            unsafe {
                GlobalFree(hmem);
            }
            return Err("EmptyClipboard failed".to_string());
        }

        if unsafe { SetClipboardData(CF_UNICODETEXT, hmem) }.is_null() {
            unsafe {
                GlobalFree(hmem);
            }
            return Err("SetClipboardData failed".to_string());
        }

        // Windows owns `hmem` after SetClipboardData succeeds; never GlobalFree it.
        Ok(())
    }
}

#[cfg(windows)]
pub fn read_text() -> Result<String, String> {
    win::read_text()
}

#[cfg(windows)]
pub fn write_text(text: &str) -> Result<(), String> {
    win::write_text(text)
}

#[cfg(not(windows))]
pub fn read_text() -> Result<String, String> {
    Err("Native clipboard not supported on this platform".to_string())
}

#[cfg(not(windows))]
pub fn write_text(_text: &str) -> Result<(), String> {
    Err("Native clipboard not supported on this platform".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_roundtrip_handles_ascii_persian_multiline_and_nul_terminator() {
        let samples = [
            "",
            "git status --short",
            "سلام دنیا\r\nRTL Terminal 🚀",
        ];

        for sample in samples {
            let encoded = encode_utf16_nul(sample);
            assert_eq!(encoded.last().copied(), Some(0));
            assert_eq!(decode_utf16_nul_terminated(&encoded), sample);
        }

        // Ignore trailing garbage after the first NUL unit.
        let mut with_trailing = encode_utf16_nul("hello");
        with_trailing.extend_from_slice(&[b'x' as u16, b'y' as u16, 0]);
        assert_eq!(decode_utf16_nul_terminated(&with_trailing), "hello");

        // Handle unterminated slices cleanly too.
        let unterminated: Vec<u16> = "abc".encode_utf16().collect();
        assert_eq!(decode_utf16_nul_terminated(&unterminated), "abc");
    }
}
