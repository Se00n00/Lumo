//! Lumo Tauri library target: shared desktop/mobile setup and run loop.
//! Desktop spawns the bundled backend; Android runs standalone OpenCode chat
//! and can optionally pair with a PC backend.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(desktop)]
mod backend;
mod opencode;

#[cfg(desktop)]
use tauri::Manager;
use tauri::webview::{PermissionKind, PermissionResponse};

/// Build and run the Lumo Tauri application on desktop or mobile.
///
/// Grants microphone/camera requests from the webview and, on desktop,
/// spawns and tears down the bundled Python backend alongside the window.
///
/// ..
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![opencode::opencode_chat])
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Microphone => PermissionResponse::Allow,
            PermissionKind::Camera => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        });
    #[cfg(desktop)]
    let builder = builder.setup(|app| {
        let state = backend::BackendState::new();
        if let Err(err) = backend::spawn(app.handle(), &state) {
            eprintln!("backend start failed: {err}");
        }
        app.manage(state);
        #[cfg(any(
            target_os = "linux",
            target_os = "dragonfly",
            target_os = "freebsd",
            target_os = "openbsd",
            target_os = "netbsd"
        ))]
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.with_webview(|webview| {
                use gtk::gdk;
                use gtk::prelude::{WidgetExt, WidgetExtManual};
                use gtk::glib;
                use webkit2gtk::WebViewExt;

                let view = webview.inner();
                view.set_zoom_level(1.0);
                view.connect_zoom_level_notify(|view| {
                    if (view.zoom_level() - 1.0).abs() > f64::EPSILON {
                        view.set_zoom_level(1.0);
                    }
                });
                view.add_events(
                    gdk::EventMask::TOUCHPAD_GESTURE_MASK
                        | gdk::EventMask::SCROLL_MASK
                        | gdk::EventMask::SMOOTH_SCROLL_MASK
                        | gdk::EventMask::KEY_PRESS_MASK,
                );
                view.connect_event(|_, event| {
                    let zoom_key = matches!(
                        event.keyval(),
                        Some(0x2b | 0x2d | 0x3d | 0x30 | 0xffab | 0xffad | 0xffb0)
                    );
                    let modifiers = event
                        .state()
                        .map(|state| {
                            state
                                .intersects(gdk::ModifierType::CONTROL_MASK | gdk::ModifierType::META_MASK)
                        })
                        .unwrap_or(false);
                    let block = match event.event_type() {
                        gdk::EventType::TouchpadPinch => true,
                        gdk::EventType::Scroll => modifiers,
                        gdk::EventType::KeyPress => modifiers && zoom_key,
                        _ => false,
                    };
                    if block {
                        glib::Propagation::Stop
                    } else {
                        glib::Propagation::Proceed
                    }
                });
            });
        }
        Ok(())
    });
    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|_app, _event| {
        #[cfg(desktop)]
        if matches!(
            _event,
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
        ) {
            if let Some(state) = _app.try_state::<backend::BackendState>() {
                backend::kill(&state);
            }
        }
    });
}
