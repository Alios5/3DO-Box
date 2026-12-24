#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod claude;
mod eleven;
mod kid;
mod mcp;
mod project;
mod voice;
mod web;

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
            project::list_projects,
            project::create_project,
            project::open_project,
            project::pick_project,
            project::save_project,
            project::save_project_as,
            project::rename_project,
            project::duplicate_project,
            project::forget_project,
            project::trash_project,
            project::reveal_project,
            project::export_image,
            project::export_model,
            project::export_sound,
            voice::list_voices,
            voice::say,
            claude::open_claude,
            eleven::eleven_account,
            eleven::eleven_voices,
            eleven::eleven_say,
            eleven::eleven_design,
            eleven::eleven_keep,
            kid::kid_account,
            kid::kid_voices,
            kid::kid_example,
            kid::kid_say,
        ])
        .run(tauri::generate_context!())
        .expect("3DO-Box n'a pas pu démarrer");
}
