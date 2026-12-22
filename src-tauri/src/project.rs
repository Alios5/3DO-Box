//! The character's folder: Documents/3DO-Box.
// shortcut: one character at a time, add a project picker when a second one is needed

use std::{fs, io, path::PathBuf, time::SystemTime};

use tauri::{
    AppHandle, Manager,
    ipc::{InvokeBody, Request, Response},
};

const FILES: [&str; 4] = ["front.png", "side.png", "back.png", "character.js"];

fn path_of(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !FILES.contains(&name) {
        return Err(format!("Fichier non autorisé : {name}"));
    }
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(documents.join("3DO-Box").join(name))
}

/// Empty when the file does not exist yet.
#[tauri::command]
pub fn read_file(app: AppHandle, name: &str) -> Result<Response, String> {
    match fs::read(path_of(&app, name)?) {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Response::new(Vec::new())),
        Err(e) => Err(format!("{name} : {e}")),
    }
}

/// Raw bytes in the body, file name in the `name` header.
#[tauri::command]
pub fn write_file(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let name = request
        .headers()
        .get("name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Contenu attendu en octets".into());
    };
    let path = path_of(&app, name)?;
    let save = || -> io::Result<()> {
        let folder = path.parent().unwrap();
        let history = folder.join("history");
        fs::create_dir_all(&history)?;
        // Every replaced version stays in history/, so no edit can lose a character.
        if path.exists() {
            let now = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or_default();
            fs::copy(&path, history.join(format!("{}-{name}", now.as_millis())))?;
        }
        let draft = folder.join(format!("{name}.tmp"));
        fs::write(&draft, bytes)?;
        fs::rename(&draft, &path)
    };
    save().map_err(|e| format!("{name} : {e}"))
}
