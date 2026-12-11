//! Keeps the visible widget frame on screen while a WebView2 surface repaints.
use std::{
    ptr::{null, null_mut},
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, SIZE},
    Graphics::{
        Dwm::DwmFlush,
        Gdi::{
            CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
            BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        },
    },
    Storage::Xps::PrintWindow,
    UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetWindowLongW, SetWindowPos, ShowWindow,
        UpdateLayeredWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SW_SHOWNOACTIVATE, ULW_COLORKEY, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    },
};

use crate::WidgetRect;

type ActiveCover = Option<(u64, mpsc::Sender<()>)>;
static ACTIVE: Mutex<ActiveCover> = Mutex::new(None);
const START_TIMEOUT: Duration = Duration::from_millis(120);
const COVER_LIFETIME: Duration = Duration::from_millis(320);
const PW_RENDERFULLCONTENT: u32 = 2;

pub(super) fn show(widget: HWND, rect: WidgetRect, ticket: u64) -> bool {
    let Ok(mut active) = ACTIVE.lock() else {
        return false;
    };
    active.take();
    // PrintWindow can call back into the HWND's owner. Keep it off the GUI thread
    // and bound how long the transition waits for the temporary overlay.
    let widget = widget as isize;
    let deadline = Instant::now() + START_TIMEOUT;
    let (ready, result) = mpsc::sync_channel(1);
    let (stop, stopped) = mpsc::channel();
    std::thread::spawn(move || {
        let Some(cover) = capture(widget as HWND, rect, deadline) else {
            return;
        };
        if ready.send(()).is_ok() {
            let _ = stopped.recv_timeout(COVER_LIFETIME);
        }
        unsafe { DestroyWindow(cover) };
    });
    if result.recv_timeout(START_TIMEOUT).is_err() {
        return false;
    }
    *active = Some((ticket, stop));
    true
}

pub(super) fn release(ticket: u64) {
    if let Ok(mut active) = ACTIVE.lock() {
        if active
            .as_ref()
            .is_some_and(|(current, _)| *current == ticket)
        {
            active.take();
        }
    }
}

fn capture(widget: HWND, rect: WidgetRect, deadline: Instant) -> Option<HWND> {
    let width = rect.size.width as i32;
    let height = rect.size.height as i32;
    if !(1..=2048).contains(&width) || !(1..=3200).contains(&height) {
        return None;
    }
    let dc = unsafe { CreateCompatibleDC(null_mut()) };
    if dc.is_null() {
        return None;
    }
    let mut pixels = null_mut();
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..unsafe { std::mem::zeroed() }
        },
        ..unsafe { std::mem::zeroed() }
    };
    let bitmap = unsafe { CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0) };
    if bitmap.is_null() {
        unsafe { DeleteDC(dc) };
        return None;
    }
    let old = unsafe { SelectObject(dc, bitmap) };
    let cover = if unsafe { PrintWindow(widget, dc, PW_RENDERFULLCONTENT) } != 0 {
        unsafe { GdiFlush() };
        // PrintWindow flattens transparent WebView2 pixels to black. Color-key
        // those pixels so the handoff layer only covers the capsule and its pets.
        let raster =
            unsafe { std::slice::from_raw_parts(pixels.cast::<u32>(), (width * height) as usize) };
        if Instant::now() < deadline && raster.iter().any(|pixel| pixel & 0x00ff_ffff != 0) {
            show_layer(widget, rect, dc, width, height)
        } else {
            None
        }
    } else {
        None
    };
    unsafe {
        SelectObject(dc, old);
        DeleteObject(bitmap);
        DeleteDC(dc);
    }
    cover
}

fn show_layer(
    widget: HWND,
    rect: WidgetRect,
    dc: windows_sys::Win32::Graphics::Gdi::HDC,
    width: i32,
    height: i32,
) -> Option<HWND> {
    let class = [83u16, 84, 65, 84, 73, 67, 0]; // STATIC
    let position = POINT {
        x: rect.position.x,
        y: rect.position.y,
    };
    let size = SIZE {
        cx: width,
        cy: height,
    };
    let source = POINT { x: 0, y: 0 };
    let cover = unsafe {
        CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class.as_ptr(),
            null(),
            WS_POPUP,
            position.x,
            position.y,
            width,
            height,
            widget,
            null_mut(),
            null_mut(),
            null(),
        )
    };
    if cover.is_null() {
        return None;
    }
    unsafe {
        if UpdateLayeredWindow(
            cover,
            null_mut(),
            &position,
            &size,
            dc,
            &source,
            0,
            null(),
            ULW_COLORKEY,
        ) == 0
        {
            DestroyWindow(cover);
            return None;
        }
        if GetWindowLongW(widget, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 {
            SetWindowPos(
                cover,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            );
        }
        ShowWindow(cover, SW_SHOWNOACTIVATE);
        DwmFlush();
    }
    Some(cover)
}
