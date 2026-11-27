use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State,
};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::Message;

struct BridgeState {
    outbound_tx: broadcast::Sender<String>,
    session_token: Arc<Mutex<String>>,
    idle_passthrough: Arc<AtomicBool>,
}

fn position_top_right(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(Some(monitor)) = win.current_monitor() {
            let work_pos = monitor.position();
            let mon_size = monitor.size();
            let scale = monitor.scale_factor();
            let win_w = (336.0 * scale) as i32;
            let margin = (18.0 * scale) as i32;
            let x = work_pos.x + (mon_size.width as i32) - win_w - margin;
            let y = work_pos.y + margin;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
}

#[tauri::command]
fn send_chat_to_webapp(text: String, state: State<'_, BridgeState>) -> Result<(), String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Ok(());
    }
    let token = state
        .session_token
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let payload = json!({
        "type": "SEND_CHAT",
        "text": clean,
        "token": token
    })
    .to_string();
    let _ = state.outbound_tx.send(payload);
    Ok(())
}

#[tauri::command]
fn hide_floating_window(app: AppHandle, state: State<'_, BridgeState>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
    let payload = json!({
        "type": "VISIBILITY_CHANGED",
        "visible": false
    })
    .to_string();
    let _ = state.outbound_tx.send(payload);
}

#[tauri::command]
fn set_idle_passthrough(app: AppHandle, idle: bool, state: State<'_, BridgeState>) {
    state.idle_passthrough.store(idle, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_ignore_cursor_events(idle);
    }
}

#[tauri::command]
fn reset_window_corner(app: AppHandle) {
    position_top_right(&app);
}

#[tauri::command]
fn set_expanded_height(app: AppHandle, expanded: bool) {
    if let Some(win) = app.get_webview_window("main") {
        let h = if expanded { 430.0 } else { 290.0 };
        let _ = win.set_size(LogicalSize::new(336.0, h));
    }
}

fn spawn_loopback_ws_server(
    app: AppHandle,
    outbound_tx: broadcast::Sender<String>,
    session_token: Arc<Mutex<String>>,
) {
    tauri::async_runtime::spawn(async move {
        // Strictly loopback-only: never exposed to LAN or external networks
        let listener = match TcpListener::bind("127.0.0.1:47821").await {
            Ok(l) => l,
            Err(err) => {
                eprintln!("Webchat Companion loopback bind error: {}", err);
                return;
            }
        };

        while let Ok((stream, _addr)) = listener.accept().await {
            let app_handle = app.clone();
            let tx = outbound_tx.clone();
            let mut rx = outbound_tx.subscribe();
            let token_arc = session_token.clone();

            tauri::async_runtime::spawn(async move {
                let ws_stream = match tokio_tungstenite::accept_async(stream).await {
                    Ok(ws) => ws,
                    Err(_) => return,
                };
                let (mut ws_write, mut ws_read) = ws_stream.split();

                let write_task = tauri::async_runtime::spawn(async move {
                    while let Ok(msg) = rx.recv().await {
                        if ws_write.send(Message::Text(msg.into())).await.is_err() {
                            break;
                        }
                    }
                });

                while let Some(Ok(msg)) = ws_read.next().await {
                    if let Message::Text(text) = msg {
                        if let Ok(val) = serde_json::from_str::<Value>(&text) {
                            let msg_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
                            match msg_type {
                                "ROOM_AUTH" => {
                                    if let Some(tok) =
                                        val.get("sessionToken").and_then(|v| v.as_str())
                                    {
                                        if let Ok(mut guard) = token_arc.lock() {
                                            *guard = tok.to_string();
                                        }
                                    }
                                    let _ = app_handle.emit_to("main", "bridge:event", val);
                                }
                                "SET_VISIBLE" => {
                                    let visible = val
                                        .get("visible")
                                        .and_then(|v| v.as_bool())
                                        .unwrap_or(true);
                                    if let Some(win) = app_handle.get_webview_window("main") {
                                        if visible {
                                            let _ = win.show();
                                            let _ = win.set_ignore_cursor_events(false);
                                            if val
                                                .get("focus")
                                                .and_then(|v| v.as_bool())
                                                .unwrap_or(false)
                                            {
                                                let _ = win.set_focus();
                                            }
                                        } else {
                                            // Hiding never disconnects WebSocket or room
                                            let _ = win.hide();
                                        }
                                    }
                                }
                                "ANNOT_EVENT" => {
                                    if let Some(annot_win) =
                                        app_handle.get_webview_window("annotations")
                                    {
                                        let _ = annot_win.set_ignore_cursor_events(true);
                                        let payload =
                                            val.get("payload").cloned().unwrap_or(Value::Null);
                                        let a_type = payload
                                            .get("type")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("");
                                        if a_type == "annot_st" {
                                            let _ = annot_win.show();
                                        } else if a_type == "annot_clear" {
                                            let _ = annot_win.hide();
                                        }
                                        let _ = app_handle.emit_to(
                                            "annotations",
                                            "annot:event",
                                            payload,
                                        );
                                    }
                                }
                                "ROOM_DISCONNECTED" => {
                                    if let Ok(mut guard) = token_arc.lock() {
                                        guard.clear();
                                    }
                                    if let Some(annot_win) =
                                        app_handle.get_webview_window("annotations")
                                    {
                                        let _ = annot_win.hide();
                                        let _ = app_handle.emit_to(
                                            "annotations",
                                            "annot:event",
                                            json!({ "type": "annot_clear" }),
                                        );
                                    }
                                    let _ = app_handle.emit_to("main", "bridge:event", val);
                                }
                                _ => {
                                    let _ = app_handle.emit_to("main", "bridge:event", val);
                                }
                            }
                        }
                    }
                }

                write_task.abort();
                let _ = tx.send(json!({ "type": "PING_ACK" }).to_string());
            });
        }
    });
}

fn spawn_cursor_proximity_watcher(app: AppHandle, idle_passthrough: Arc<AtomicBool>) {
    tauri::async_runtime::spawn(async move {
        let mut was_near = false;
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(110));
        loop {
            interval.tick().await;
            if let Some(win) = app.get_webview_window("main") {
                let visible = win.is_visible().unwrap_or(false);
                if !visible {
                    was_near = false;
                    continue;
                }
                let is_idle = idle_passthrough.load(Ordering::SeqCst);
                if !is_idle {
                    was_near = false;
                    continue;
                }

                if let (Ok(cursor), Ok(pos), Ok(size)) =
                    (win.cursor_position(), win.outer_position(), win.outer_size())
                {
                    let pad = 16.0;
                    let left = pos.x as f64 - pad;
                    let top = pos.y as f64 - pad;
                    let right = pos.x as f64 + size.width as f64 + pad;
                    let bottom = pos.y as f64 + size.height as f64 + pad;

                    let near = cursor.x >= left
                        && cursor.x <= right
                        && cursor.y >= top
                        && cursor.y <= bottom;

                    if near && !was_near {
                        was_near = true;
                        let _ = win.set_ignore_cursor_events(false);
                        let _ = app.emit_to("main", "companion:hover-wake", true);
                    } else if !near && was_near {
                        was_near = false;
                        if idle_passthrough.load(Ordering::SeqCst) {
                            let _ = win.set_ignore_cursor_events(true);
                            let _ = app.emit_to("main", "companion:hover-wake", false);
                        }
                    }
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let (outbound_tx, _) = broadcast::channel::<String>(64);
    let session_token = Arc::new(Mutex::new(String::new()));
    let idle_passthrough = Arc::new(AtomicBool::new(false));

    let state = BridgeState {
        outbound_tx: outbound_tx.clone(),
        session_token: session_token.clone(),
        idle_passthrough: idle_passthrough.clone(),
    };

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            send_chat_to_webapp,
            hide_floating_window,
            set_idle_passthrough,
            reset_window_corner,
            set_expanded_height
        ])
        .setup(move |app| {
            position_top_right(app.handle());

            // Ensure desktop annotation overlay is strictly click-through
            if let Some(annot_win) = app.get_webview_window("annotations") {
                let _ = annot_win.set_ignore_cursor_events(true);
            }

            // Build native Windows System Tray for instant show/hide/restore
            let show_i = MenuItem::with_id(app, "show", "Show Floating Chat", true, None::<&str>)?;
            let hide_i = MenuItem::with_id(app, "hide", "Hide Floating Chat", true, None::<&str>)?;
            let corner_i =
                MenuItem::with_id(app, "corner", "Reset to Top-Right", true, None::<&str>)?;
            let clear_annot_i = MenuItem::with_id(
                app,
                "clear_annot",
                "Clear Screen Annotations",
                true,
                None::<&str>,
            )?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit Companion", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &hide_i, &corner_i, &clear_annot_i, &quit_i])?;

            let tray_tx = outbound_tx.clone();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Webchat Floating Companion")
                .on_menu_event(move |app_handle, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_ignore_cursor_events(false);
                            let _ = win.set_focus();
                            let _ = tray_tx.send(
                                json!({ "type": "VISIBILITY_CHANGED", "visible": true })
                                    .to_string(),
                            );
                        }
                    }
                    "hide" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.hide();
                            let _ = tray_tx.send(
                                json!({ "type": "VISIBILITY_CHANGED", "visible": false })
                                    .to_string(),
                            );
                        }
                    }
                    "corner" => position_top_right(app_handle),
                    "clear_annot" => {
                        if let Some(annot_win) = app_handle.get_webview_window("annotations") {
                            let _ = annot_win.hide();
                            let _ = app_handle.emit_to(
                                "annotations",
                                "annot:event",
                                json!({ "type": "annot_clear" }),
                            );
                        }
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                let _ = win.show();
                                let _ = win.set_ignore_cursor_events(false);
                                let _ = win.set_focus();
                            }
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            spawn_loopback_ws_server(
                app.handle().clone(),
                outbound_tx.clone(),
                session_token.clone(),
            );
            spawn_cursor_proximity_watcher(app.handle().clone(), idle_passthrough.clone());

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Webchat Windows Companion");
}
