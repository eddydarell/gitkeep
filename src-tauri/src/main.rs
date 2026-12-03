#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    process::{Child, Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const ADDRESS: &str = "127.0.0.1:4174";
const URL: &str = "http://127.0.0.1:4174/";

#[derive(Default)]
struct ServerState {
    child: Mutex<Option<Child>>,
    stopping: AtomicBool,
}

fn parse_power_source(text: &str) -> &'static str {
    if text.contains("AC Power") { "plugged-in" }
    else if text.contains("Battery Power") { "battery" }
    else { "unknown" }
}

#[tauri::command]
fn power_source() -> &'static str {
    let output = Command::new("/usr/bin/pmset").args(["-g", "batt"]).output();
    match output {
        Ok(result) if result.status.success() => parse_power_source(&String::from_utf8_lossy(&result.stdout)),
        _ => "unknown",
    }
}

fn request(path: &str) -> Result<Option<String>, String> {
    let address: SocketAddr = ADDRESS.parse().map_err(|_| "Invalid server address")?;
    let mut socket = match TcpStream::connect_timeout(&address, Duration::from_millis(300)) {
        Ok(socket) => socket,
        Err(error) if matches!(error.kind(), std::io::ErrorKind::ConnectionRefused | std::io::ErrorKind::TimedOut) => return Ok(None),
        Err(error) => return Err(format!("Cannot connect to local server: {error}")),
    };
    socket.set_read_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
    socket.set_write_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
    write!(socket, "GET {path} HTTP/1.1\r\nHost: {ADDRESS}\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
    let mut response = Vec::new();
    socket.take(1024 * 1024).read_to_end(&mut response).map_err(|e| e.to_string())?;
    let response = String::from_utf8(response).map_err(|_| "Invalid local server response")?;
    if !response.starts_with("HTTP/1.1 200 ") { return Err("The local server returned an unexpected response.".into()); }
    let (_, body) = response.split_once("\r\n\r\n").ok_or("Invalid HTTP response")?;
    Ok(Some(body.to_owned()))
}

fn health_pid(body: &str) -> Result<u32, String> {
    let health: serde_json::Value = serde_json::from_str(body).map_err(|_| "Port 4174 is occupied by a non-Gitkeep service.")?;
    if health["service"] != "gitkeep" || health["protocol"] != 1 || health["ok"] != true {
        return Err("Port 4174 is occupied by an incompatible service. Stop it and try again.".into());
    }
    health["pid"].as_u64().and_then(|value| u32::try_from(value).ok()).filter(|pid| *pid != 0)
        .ok_or_else(|| "The Gitkeep server is incompatible; restart it and try again.".into())
}

/// Refuse unknown services on the fixed port instead of connecting to or terminating them.
fn probe() -> Result<Option<u32>, String> {
    let Some(body) = request("/api/health")? else { return Ok(None) };
    let pid = health_pid(&body)?;
    let page = request("/")?.ok_or("The Gitkeep server is not serving the app.")?;
    if !page.contains("id=\"root\"") { return Err("The existing Gitkeep server is not serving the built app. Run npm run build and restart the server.".into()); }
    Ok(Some(pid))
}

fn stop_owned(state: &ServerState) {
    state.stopping.store(true, Ordering::SeqCst);
    let Ok(mut guard) = state.child.lock() else { return };
    if let Some(mut child) = guard.take() {
        // SIGTERM lets the server flush data and shut down its connectors.
        let _ = Command::new("/bin/kill").args(["-TERM", &child.id().to_string()]).status();
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) { return; }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn start_server(app: &tauri::AppHandle, state: &ServerState) -> Result<(), String> {
    if probe()?.is_some() { return Ok(()); }
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?.join("gitkeep");
    let mut paths: Vec<_> = std::env::var_os("PATH").map(|value| std::env::split_paths(&value).collect()).unwrap_or_default();
    for path in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        let path = std::path::PathBuf::from(path);
        if !paths.contains(&path) { paths.push(path); }
    }
    if let Some(home) = std::env::var_os("HOME") { paths.push(std::path::PathBuf::from(home).join(".local/bin")); }
    let path = std::env::join_paths(paths).map_err(|e| e.to_string())?;
    {
        let mut guard = state.child.lock().map_err(|_| "Server state unavailable")?;
        if state.stopping.load(Ordering::SeqCst) { return Err("Application is closing.".into()); }
        let child = Command::new(resources.join("node"))
            .arg(resources.join("server.mjs"))
            .env("NODE_ENV", "production")
            .env("PORT", "4174")
            .env("PATH", path)
            .env("GITKEEP_WEB_ROOT", resources.join("dist"))
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| format!("Could not start the bundled server: {e}"))?;
        *guard = Some(child);
    }
    let deadline = Instant::now() + Duration::from_secs(45);
    while Instant::now() < deadline && !state.stopping.load(Ordering::SeqCst) {
        if let Some(pid) = probe()? {
            let mut guard = state.child.lock().map_err(|_| "Server state unavailable")?;
            if let Some(child) = guard.as_mut() {
                if child.id() != pid {
                    // Another Gitkeep instance won the bind race; do not own it.
                    let _ = child.kill();
                    let _ = child.wait();
                    *guard = None;
                }
            }
            return Ok(());
        }
        {
            let mut guard = state.child.lock().map_err(|_| "Server state unavailable")?;
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() { return Err(format!("The Gitkeep server exited before starting ({status}).")); }
            }
        }
        thread::sleep(Duration::from_millis(250));
    }
    Err("The Gitkeep server did not become ready in time.".into())
}

#[cfg(test)]
mod tests {
    use super::{health_pid, parse_power_source};

    #[test]
    fn detects_power_and_handles_unknown() {
        assert_eq!(parse_power_source("Now drawing from 'AC Power'"), "plugged-in");
        assert_eq!(parse_power_source("Now drawing from 'Battery Power'"), "battery");
        assert_eq!(parse_power_source("unavailable"), "unknown");
    }

    #[test]
    fn accepts_only_compatible_health_responses() {
        assert_eq!(health_pid(r#"{"ok":true,"service":"gitkeep","protocol":1,"pid":42}"#), Ok(42));
        assert!(health_pid(r#"{"ok":true,"service":"other","protocol":1,"pid":42}"#).is_err());
        assert!(health_pid(r#"{"ok":true,"service":"gitkeep","protocol":1,"pid":0}"#).is_err());
        assert!(health_pid("not json").is_err());
    }
}

fn main() {
    let state = Arc::new(ServerState::default());
    let cleanup = Arc::clone(&state);
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![power_source])
        .setup(move |app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Gitkeep").inner_size(1440.0, 900.0).min_inner_size(800.0, 600.0)
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .build()?;
            let handle = app.handle().clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { .. } = event { handle.exit(0); }
            });
            let handle = app.handle().clone();
            let state = Arc::clone(&state);
            thread::spawn(move || {
                match start_server(&handle, &state) {
                    Ok(()) if !state.stopping.load(Ordering::SeqCst) => {
                        if let Err(error) = window.navigate(URL.parse().expect("valid local URL")) {
                            let message = serde_json::to_string(&format!("Could not open Gitkeep: {error}")).unwrap();
                            let _ = window.eval(&format!("document.getElementById('status').textContent = {message}"));
                        }
                    }
                    Err(error) if !state.stopping.load(Ordering::SeqCst) => {
                        let message = serde_json::to_string(&error).unwrap();
                        let _ = window.eval(&format!("document.getElementById('status').textContent = {message}"));
                    }
                    _ => {}
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to create Gitkeep desktop")
        .run(move |_app, event| {
            if matches!(event, tauri::RunEvent::Exit) { stop_owned(&cleanup); }
        });
}
