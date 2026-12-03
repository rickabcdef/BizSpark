//! 手机壳命令层（M2，PM 2026-12-02）。
//!
//! 职责：只做真实磁盘 IO 与路径解析——引擎（前端 TS）不直接触盘。
//! - shell_paths：数据目录 + 导出目录（确保存在）
//! - read_text / write_text：状态持久化（原子写：tmp + rename）
//! - write_export_text / write_export_bytes：导出落盘（CSV 带 BOM 文本 / PDF base64）
//! - open_file / open_export_folder：M3 接 Android Intent（当前占位，静默成功）
//!
//! 导出目录路线图：M2 先用应用专属目录（免权限、零拒绝路径）；Download 公共目录
//! 落点（老板验收口径）在真机验收阶段升级 MediaStore 方案（task #63）。

use base64::Engine as _;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Serialize)]
pub struct ShellPaths {
    pub app_data_dir: String,
    pub export_dir: String,
}

fn ensure_dir(p: &PathBuf) -> Result<(), String> {
    fs::create_dir_all(p).map_err(|e| format!("mkdir {}: {}", p.display(), e))
}

/// 原子写：先写 .tmp 再 rename（对应引擎 StoreFs.writeStateFile 的实现承诺）。
fn atomic_write_text(path: &PathBuf, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_all().ok();
    drop(f);
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn write_bytes_direct(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(path, bytes).map_err(|e| e.to_string())
}

/// M4r4 诊断日志：进程内关键事件追加写入应用私有文件，
/// 由 MainActivity（Kotlin）周期同步到 Download/Buzidea 供用户取走。
const BOOT_LOG: &str = "/data/user/0/com.buzidea.app/files/boot_log.txt";

fn boot_log(line: &str) {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    if let Some(parent) = std::path::Path::new(BOOT_LOG).parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(BOOT_LOG) {
        let _ = writeln!(f, "[{ts}] {line}");
    }
}

#[tauri::command]
fn shell_paths(app: tauri::AppHandle) -> Result<ShellPaths, String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let export = data.join("exports");
    ensure_dir(&data)?;
    ensure_dir(&export)?;
    Ok(ShellPaths {
        app_data_dir: data.to_string_lossy().into_owned(),
        export_dir: export.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn read_text(path: String) -> Option<String> {
    fs::read_to_string(&path).ok()
}

#[tauri::command]
fn write_text(path: String, text: String) -> bool {
    atomic_write_text(&PathBuf::from(&path), &text).is_ok()
}

#[tauri::command]
fn write_export_text(path: String, text: String) -> Result<(), String> {
    write_bytes_direct(&PathBuf::from(&path), text.as_bytes())
}

#[tauri::command]
fn write_export_bytes(path: String, data_b64: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_b64)
        .map_err(|e| e.to_string())?;
    write_bytes_direct(&PathBuf::from(&path), &bytes)
}

/// M3：Android Intent ACTION_VIEW（PDF/CSV 用系统应用打开）。当前占位。
#[tauri::command]
fn open_file(_app: tauri::AppHandle, _path: String) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn open_export_folder(_app: tauri::AppHandle, _path: String) -> Result<(), String> {
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 单一日志文件持续追加；每次启动打版本分隔头（用户要求：一个文件上读写+追加）
    boot_log("==================================================");
    boot_log("==== 启动 Buzidea 1.0.0-m4r7 ====");
    boot_log("native: run() entered");
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            shell_paths,
            read_text,
            write_text,
            write_export_text,
            write_export_bytes,
            open_file,
            open_export_folder,
        ])
        .setup(|app| {
            boot_log("native: setup (app built)");
            match app.get_webview_window("main") {
                Some(w) => {
                    let url = w.url().map(|u| u.to_string()).unwrap_or_default();
                    boot_log(&format!("native: webview exists at setup, url={url}"));
                }
                None => boot_log("native: webview not yet registered at setup (mobile: created later via Activity JNI)"),
            }
            match app.path().app_data_dir() {
                Ok(dir) => boot_log(&format!("native: app_data_dir={}", dir.display())),
                Err(e) => boot_log(&format!("native: app_data_dir resolve failed: {e}")),
            }
            Ok(())
        })
        .on_page_load(|_webview, payload| {
            boot_log(&format!(
                "native: page-load {:?} url={}",
                payload.event(),
                payload.url()
            ));
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    boot_log("native: entering run loop");
    app.run(|_app_handle, event| {
        // 只记录有意义的事件，跳过每帧 MainEventsCleared 防刷屏
        match event {
            tauri::RunEvent::Ready => boot_log("native: run-event Ready"),
            tauri::RunEvent::Exit => boot_log("native: run-event Exit"),
            tauri::RunEvent::ExitRequested { .. } => boot_log("native: run-event ExitRequested"),
            tauri::RunEvent::WindowEvent { label, event, .. } => {
                boot_log(&format!("native: run-event WindowEvent label={label} ev={event:?}"));
            }
            tauri::RunEvent::WebviewEvent { label, event, .. } => {
                boot_log(&format!("native: run-event WebviewEvent label={label} ev={event:?}"));
            }
            _ => {}
        }
    });
}
