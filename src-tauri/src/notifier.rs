use crate::protocol::ToastLevel;

pub fn format_duration_short(ms: u64) -> String {
    let total_secs = ms / 1000;
    if total_secs < 60 {
        format!("{}s", total_secs)
    } else {
        let mins = total_secs / 60;
        let secs = total_secs % 60;
        if secs == 0 {
            format!("{}m", mins)
        } else {
            format!("{}m {}s", mins, secs)
        }
    }
}

fn encode_fixed_utf16<const N: usize>(text: &str) -> [u16; N] {
    let mut buf = [0u16; N];
    if N == 0 {
        return buf;
    }
    for (idx, unit) in text.encode_utf16().take(N - 1).enumerate() {
        buf[idx] = unit;
    }
    buf[N - 1] = 0;
    buf
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::{Mutex, OnceLock};

    const NIF_ICON: u32 = 0x0000_0002;
    const NIF_TIP: u32 = 0x0000_0004;
    const NIF_INFO: u32 = 0x0000_0010;

    const NIM_ADD: u32 = 0x0000_0000;
    const NIM_MODIFY: u32 = 0x0000_0001;
    const NIM_DELETE: u32 = 0x0000_0002;

    const NIIF_INFO: u32 = 0x0000_0001;
    const NIIF_WARNING: u32 = 0x0000_0002;
    const NIIF_ERROR: u32 = 0x0000_0003;

    const IDI_APPLICATION: *const u16 = 32512 as *const u16;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct NotifyIconDataW {
        cb_size: u32,
        h_wnd: *mut c_void,
        u_id: u32,
        u_flags: u32,
        u_callback_message: u32,
        h_icon: *mut c_void,
        sz_tip: [u16; 128],
        dw_state: u32,
        dw_state_mask: u32,
        sz_info: [u16; 256],
        u_timeout_or_version: u32,
        sz_info_title: [u16; 64],
        dw_info_flags: u32,
        guid_item: Guid,
        h_balloon_icon: *mut c_void,
    }

    #[link(name = "user32")]
    extern "system" {
        fn CreateWindowExW(
            dw_ex_style: u32,
            lp_class_name: *const u16,
            lp_window_name: *const u16,
            dw_style: u32,
            x: i32,
            y: i32,
            n_width: i32,
            n_height: i32,
            h_wnd_parent: *mut c_void,
            h_menu: *mut c_void,
            h_instance: *mut c_void,
            lp_param: *mut c_void,
        ) -> *mut c_void;
        fn DestroyWindow(h_wnd: *mut c_void) -> i32;
        fn LoadIconW(h_instance: *mut c_void, lp_icon_name: *const u16) -> *mut c_void;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn Shell_NotifyIconW(dw_message: u32, lp_data: *const NotifyIconDataW) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
    }

    struct TrayState {
        hwnd_raw: usize,
        added: bool,
    }

    static TRAY_STATE: OnceLock<Mutex<TrayState>> = OnceLock::new();

    fn tray_mutex() -> &'static Mutex<TrayState> {
        TRAY_STATE.get_or_init(|| {
            Mutex::new(TrayState {
                hwnd_raw: 0,
                added: false,
            })
        })
    }

    fn base_nid(hwnd: *mut c_void) -> NotifyIconDataW {
        let h_inst = unsafe { GetModuleHandleW(ptr::null()) };
        let h_icon = unsafe { LoadIconW(h_inst, IDI_APPLICATION) };
        NotifyIconDataW {
            cb_size: std::mem::size_of::<NotifyIconDataW>() as u32,
            h_wnd: hwnd,
            u_id: 1,
            u_flags: NIF_ICON | NIF_TIP,
            u_callback_message: 0,
            h_icon,
            sz_tip: encode_fixed_utf16("FlowTerm"),
            dw_state: 0,
            dw_state_mask: 0,
            sz_info: [0; 256],
            u_timeout_or_version: 5000,
            sz_info_title: [0; 64],
            dw_info_flags: 0,
            guid_item: Guid {
                data1: 0,
                data2: 0,
                data3: 0,
                data4: [0; 8],
            },
            h_balloon_icon: ptr::null_mut(),
        }
    }

    pub fn show_toast(level: ToastLevel, title: &str, body: &str) {
        let Ok(mut state) = tray_mutex().lock() else {
            return;
        };

        if state.hwnd_raw == 0 {
            let class_name = encode_fixed_utf16::<16>("STATIC");
            let win_name = encode_fixed_utf16::<32>("RTLTerminalNotify");
            let hwnd_message = (-3isize) as *mut c_void;
            let hwnd = unsafe {
                CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    win_name.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    hwnd_message,
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null_mut(),
                )
            };
            if hwnd.is_null() {
                return;
            }
            state.hwnd_raw = hwnd as usize;
        }

        let hwnd = state.hwnd_raw as *mut c_void;
        let mut nid = base_nid(hwnd);
        if !state.added {
            unsafe {
                Shell_NotifyIconW(NIM_ADD, &nid);
            }
            state.added = true;
        }

        nid.u_flags = NIF_ICON | NIF_TIP | NIF_INFO;
        nid.sz_info_title = encode_fixed_utf16(title);
        nid.sz_info = encode_fixed_utf16(body);
        nid.dw_info_flags = match level {
            ToastLevel::Warning => NIIF_WARNING,
            ToastLevel::Error => NIIF_ERROR,
            ToastLevel::Info | ToastLevel::Success => NIIF_INFO,
        };

        unsafe {
            Shell_NotifyIconW(NIM_MODIFY, &nid);
        }
    }

    pub fn shutdown() {
        let Ok(mut state) = tray_mutex().lock() else {
            return;
        };
        if state.hwnd_raw != 0 {
            let hwnd = state.hwnd_raw as *mut c_void;
            if state.added {
                let nid = base_nid(hwnd);
                unsafe {
                    Shell_NotifyIconW(NIM_DELETE, &nid);
                }
                state.added = false;
            }
            unsafe {
                DestroyWindow(hwnd);
            }
            state.hwnd_raw = 0;
        }
    }
}

#[cfg(windows)]
pub fn show_toast(level: ToastLevel, title: &str, body: &str) {
    win::show_toast(level, title, body);
}

#[cfg(windows)]
pub fn shutdown() {
    win::shutdown();
}

#[cfg(not(windows))]
pub fn show_toast(_level: ToastLevel, _title: &str, _body: &str) {}

#[cfg(not(windows))]
pub fn shutdown() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_fixed_utf16_and_formats_duration() {
        let short = encode_fixed_utf16::<8>("RTL");
        assert_eq!(&short[..4], &[b'R' as u16, b'T' as u16, b'L' as u16, 0]);

        let truncated = encode_fixed_utf16::<4>("ABCDEF");
        assert_eq!(truncated[3], 0);
        assert_eq!(&truncated[..3], &[b'A' as u16, b'B' as u16, b'C' as u16]);

        assert_eq!(format_duration_short(12_400), "12s");
        assert_eq!(format_duration_short(60_000), "1m");
        assert_eq!(format_duration_short(95_000), "1m 35s");
    }
}
