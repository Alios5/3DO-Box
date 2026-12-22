#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod mcp;
mod project;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let bridge = mcp::Bridge::start(app.handle().clone());
            app.manage(bridge);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mcp::mcp_reply,
            mcp::mcp_url,
            project::read_file,
            project::write_file,
        ])
        .run(tauri::generate_context!())
        .expect("3DO-Box n'a pas pu démarrer");
}
