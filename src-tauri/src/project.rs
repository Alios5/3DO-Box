//! Projects on disk: one `.3dobox` file each (JSON, written by the web view), in Documents/3DO-Box
//! unless the user saved it elsewhere.

use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine, prelude::BASE64_STANDARD};
use serde::{Deserialize, de::IgnoredAny};
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, WebviewWindow,
    ipc::{InvokeBody, Request, Response},
};

const EXTENSION: &str = "3dobox";
const TRASH: &str = "Corbeille";
const OLD: &str = "Ancien format";

type Answer<T> = Result<T, String>;

fn text(e: impl ToString) -> String {
    e.to_string()
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

pub fn home(app: &AppHandle) -> Answer<PathBuf> {
    let folder = app.path().document_dir().map_err(text)?.join("3DO-Box");
    fs::create_dir_all(&folder).map_err(text)?;
    Ok(folder)
}

/// Every project ever opened, with the time it was last opened.
type Recents = BTreeMap<String, u64>;

fn recents_file(app: &AppHandle) -> Answer<PathBuf> {
    Ok(app.path().app_config_dir().map_err(text)?.join("recents.json"))
}

fn recents(app: &AppHandle) -> Recents {
    recents_file(app)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn edit_recents(app: &AppHandle, edit: impl FnOnce(&mut Recents)) -> Answer<()> {
    let mut list = recents(app);
    edit(&mut list);
    write(&recents_file(app)?, &serde_json::to_vec(&list).map_err(text)?)
}

fn remember(app: &AppHandle, path: &Path) -> Answer<()> {
    edit_recents(app, |list| {
        list.insert(path.display().to_string(), millis(SystemTime::now()));
    })
}

/// Writes next to the file first, so that a crash can't leave half a project.
fn write(path: &Path, bytes: &[u8]) -> Answer<()> {
    let save = || -> io::Result<()> {
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)?;
        }
        let draft = path.with_extension("tmp");
        fs::write(&draft, bytes)?;
        fs::rename(&draft, path)
    };
    save().map_err(|e| format!("{} : {e}", path.display()))
}

/// The web view only reaches projects of the default folder, or that the user picked in a dialog.
fn allowed(app: &AppHandle, path: &str) -> Answer<PathBuf> {
    let file = PathBuf::from(path);
    let known = file.parent() == Some(&home(app)?) || recents(app).contains_key(path);
    if known && file.extension().is_some_and(|e| e == EXTENSION) {
        Ok(file)
    } else {
        Err(format!("Projet inconnu : {path}"))
    }
}

fn stem(path: &Path) -> String {
    path.file_stem().unwrap_or_default().to_string_lossy().into_owned()
}

fn clean(name: &str) -> Answer<String> {
    let name: String = name
        .chars()
        .filter(|c| !c.is_control() && !r#"\/:*?"<>|"#.contains(*c))
        .take(80)
        .collect();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = name.trim_end_matches('.').trim_end().to_string();
    if name.is_empty() {
        return Err("Donne un nom au projet.".into());
    }
    Ok(name)
}

/// `name.3dobox`, or `name 2.3dobox` when it is taken.
fn free(folder: &Path, name: &str) -> PathBuf {
    unused(folder, name, EXTENSION)
}

/// A path that no file has yet: "Robot.glb", then "Robot 2.glb".
fn unused(folder: &Path, name: &str, extension: &str) -> PathBuf {
    (1..)
        .map(|i| match i {
            1 => folder.join(format!("{name}.{extension}")),
            _ => folder.join(format!("{name} {i}.{extension}")),
        })
        .find(|path| !path.exists())
        .unwrap()
}

fn path_text(path: PathBuf) -> String {
    path.display().to_string()
}

/// Before projects existed, the only character lived directly in Documents/3DO-Box.
fn import_old(home: &Path) -> Answer<()> {
    const IMAGES: [&str; 3] = ["front", "side", "back"];
    let script = home.join("character.js");
    let images: Vec<_> = IMAGES
        .iter()
        .filter(|view| home.join(format!("{view}.png")).exists())
        .collect();
    if !script.exists() && images.is_empty() {
        return Ok(());
    }
    let mut references = serde_json::Map::new();
    for view in &images {
        let bytes = fs::read(home.join(format!("{view}.png"))).map_err(text)?;
        let data = format!("data:image/png;base64,{}", BASE64_STANDARD.encode(bytes));
        references.insert(view.to_string(), data.into());
    }
    let code = fs::read_to_string(&script).unwrap_or_default();
    let mut versions: Vec<(u64, String)> = fs::read_dir(home.join("history"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let at = name.strip_suffix("-character.js")?.parse().ok()?;
            Some((at, fs::read_to_string(entry.path()).ok()?))
        })
        .collect();
    if let Ok(time) = fs::metadata(&script).and_then(|m| m.modified()) {
        versions.push((millis(time), code.clone()));
    }
    versions.sort_by(|a, b| b.0.cmp(&a.0));
    versions.truncate(50);
    let versions: Vec<_> = versions.into_iter().map(|(at, code)| json!({ "at": at, "code": code })).collect();
    let project = json!({
        "format": "3do-box", "version": 1, "references": references, "code": code, "layers": {}, "versions": versions,
    });
    write(&free(home, "Mon personnage"), project.to_string().as_bytes())?;

    // The original files are kept aside, not deleted.
    let old = home.join(OLD);
    fs::create_dir_all(&old).map_err(text)?;
    let mut files = vec!["character.js".to_string(), "history".into()];
    files.extend(images.iter().map(|view| format!("{view}.png")));
    for file in files {
        if home.join(&file).exists() {
            fs::rename(home.join(&file), old.join(&file)).map_err(text)?;
        }
    }
    Ok(())
}

/// What the list of projects needs to know. The rest of the file, which may be large, is skipped.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Content {
    thumbnail: Value,
    shapes: Value,
    references: BTreeMap<String, IgnoredAny>,
}

fn summary(path: &Path, opened: u64, home: &Path) -> Value {
    let mut entry = json!({
        "path": path.display().to_string(),
        "name": stem(path),
        "folder": path.parent().map(|p| p.display().to_string()),
        "opened": opened,
        "outside": path.parent() != Some(home),
    });
    match fs::read(path).ok().and_then(|b| serde_json::from_slice::<Content>(&b).ok()) {
        Some(content) => {
            let modified = fs::metadata(path).and_then(|m| m.modified()).map(millis).unwrap_or(0);
            entry["modified"] = modified.into();
            entry["thumbnail"] = content.thumbnail;
            entry["shapes"] = content.shapes;
            entry["images"] = content.references.len().into();
        }
        None => entry["missing"] = true.into(),
    }
    entry
}

#[tauri::command]
pub async fn list_projects(app: AppHandle) -> Answer<Vec<Value>> {
    let home = home(&app)?;
    import_old(&home)?;
    let mut all = recents(&app);
    for entry in fs::read_dir(&home).map_err(text)?.flatten() {
        if entry.path().extension().is_some_and(|e| e == EXTENSION) {
            all.entry(path_text(entry.path())).or_insert(0);
        }
    }
    // A project deleted from the default folder is gone; elsewhere, its drive may just be unplugged.
    all.retain(|path, _| Path::new(path).exists() || Path::new(path).parent() != Some(&home));
    Ok(all.iter().map(|(path, opened)| summary(Path::new(path), *opened, &home)).collect())
}

#[tauri::command]
pub async fn create_project(app: AppHandle, name: String, content: String) -> Answer<String> {
    let path = free(&home(&app)?, &clean(&name)?);
    write(&path, content.as_bytes())?;
    remember(&app, &path)?;
    Ok(path_text(path))
}

#[tauri::command]
pub async fn open_project(app: AppHandle, path: String) -> Answer<Response> {
    let file = allowed(&app, &path)?;
    let content = fs::read(&file).map_err(|e| format!("{path} : {e}"))?;
    remember(&app, &file)?;
    // Raw bytes: a project with an imported model is too large to go through quickly as text.
    Ok(Response::new(content))
}

#[tauri::command]
pub async fn pick_project(app: AppHandle, window: WebviewWindow) -> Answer<Option<String>> {
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Ouvrir un projet")
        .add_filter("Projet 3DO-Box", &[EXTENSION])
        .set_directory(home(&app)?)
        .pick_file()
        .await;
    let Some(file) = picked else { return Ok(None) };
    remember(&app, file.path())?;
    Ok(Some(path_text(file.path().to_path_buf())))
}

/// Receives raw bytes: the path of the project, a line break, then its content.
#[tauri::command]
pub async fn save_project(app: AppHandle, request: Request<'_>) -> Answer<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Le projet n’est pas arrivé en entier.".into());
    };
    let end = bytes.iter().position(|b| *b == b'\n').ok_or("Le projet est arrivé sans son chemin.")?;
    let path = std::str::from_utf8(&bytes[..end]).map_err(text)?;
    write(&allowed(&app, path)?, &bytes[end + 1..])
}

#[tauri::command]
pub async fn save_project_as(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    content: String,
) -> Answer<Option<String>> {
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Enregistrer le projet sous")
        .add_filter("Projet 3DO-Box", &[EXTENSION])
        .set_directory(home(&app)?)
        .set_file_name(format!("{}.{EXTENSION}", clean(&name)?))
        .save_file()
        .await;
    let Some(file) = picked else { return Ok(None) };
    let mut path = file.path().to_path_buf();
    if path.extension().is_none_or(|e| e != EXTENSION) {
        let name = format!("{}.{EXTENSION}", path.file_name().unwrap_or_default().to_string_lossy());
        path.set_file_name(name);
        // The dialog only asked about replacing the name without its extension.
        if path.exists() {
            path = free(path.parent().unwrap_or(Path::new("")), &stem(&path));
        }
    }
    write(&path, content.as_bytes())?;
    remember(&app, &path)?;
    Ok(Some(path_text(path)))
}

#[tauri::command]
pub async fn rename_project(app: AppHandle, path: String, name: String) -> Answer<String> {
    let file = allowed(&app, &path)?;
    let target = file.with_file_name(format!("{}.{EXTENSION}", clean(&name)?));
    if target == file {
        return Ok(path);
    }
    // Windows ignores case: "robot" and "Robot" are the same file, which may still be renamed.
    let same = path_text(target.clone()).to_lowercase() == path.to_lowercase();
    if target.exists() && !same {
        return Err(format!("Un projet « {} » existe déjà dans ce dossier.", stem(&target)));
    }
    fs::rename(&file, &target).map_err(text)?;
    edit_recents(&app, |list| {
        let opened = list.remove(&path).unwrap_or(0);
        list.insert(path_text(target.clone()), opened);
    })?;
    Ok(path_text(target))
}

#[tauri::command]
pub async fn duplicate_project(app: AppHandle, path: String) -> Answer<String> {
    let file = allowed(&app, &path)?;
    let folder = file.parent().unwrap_or(Path::new("")).to_path_buf();
    let copy = free(&folder, &format!("{} - copie", stem(&file)));
    fs::copy(&file, &copy).map_err(text)?;
    remember(&app, &copy)?;
    Ok(path_text(copy))
}

/// Takes the project off the list. Its file stays where it is.
#[tauri::command]
pub async fn forget_project(app: AppHandle, path: String) -> Answer<()> {
    edit_recents(&app, |list| {
        list.remove(&path);
    })
}

/// Moves the project to Documents/3DO-Box/Corbeille, from where it can be taken back.
#[tauri::command]
pub async fn trash_project(app: AppHandle, path: String) -> Answer<()> {
    let file = allowed(&app, &path)?;
    let trash = home(&app)?.join(TRASH);
    fs::create_dir_all(&trash).map_err(text)?;
    let target = free(&trash, &stem(&file));
    if fs::rename(&file, &target).is_err() {
        // Another drive: a move is a copy, then a removal.
        fs::copy(&file, &target).map_err(text)?;
        fs::remove_file(&file).map_err(text)?;
    }
    edit_recents(&app, |list| {
        list.remove(&path);
    })
}

#[tauri::command]
pub async fn reveal_project(app: AppHandle, path: String) -> Answer<()> {
    let file = allowed(&app, &path)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", file.display()))
            .spawn()
            .map_err(text)?;
        Ok(())
    }
    #[cfg(not(windows))]
    Err(format!("Le projet est ici : {}", file.display()))
}

/// Saves a PNG, given in base64, where the user wants it.
#[tauri::command]
pub async fn export_image(window: WebviewWindow, name: String, data: String) -> Answer<Option<String>> {
    let bytes = BASE64_STANDARD.decode(data).map_err(text)?;
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Exporter une image")
        .add_filter("Image PNG", &["png"])
        .set_file_name(format!("{}.png", clean(&name)?))
        .save_file()
        .await;
    let Some(file) = picked else { return Ok(None) };
    fs::write(file.path(), bytes).map_err(text)?;
    Ok(Some(path_text(file.path().to_path_buf())))
}

/// Saves a sound, given in base64, where the user wants it.
#[tauri::command]
pub async fn export_sound(app: AppHandle, window: WebviewWindow, name: String, kind: String, data: String) -> Answer<Option<String>> {
    if !["wav", "mp3", "ogg", "m4a", "aac", "flac", "webm"].contains(&kind.as_str()) {
        return Err("Ce format de son n’est pas connu.".into());
    }
    let bytes = BASE64_STANDARD.decode(data).map_err(text)?;
    let folder = home(&app)?.join("Exports");
    fs::create_dir_all(&folder).map_err(text)?;
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Enregistrer la voix")
        .add_filter("Son", &[&kind])
        .set_directory(&folder)
        .set_file_name(format!("{}.{kind}", clean(&name)?))
        .save_file()
        .await;
    let Some(file) = picked else { return Ok(None) };
    fs::write(file.path(), bytes).map_err(text)?;
    Ok(Some(path_text(file.path().to_path_buf())))
}

/// Saves a GLB, given in base64: where the user wants it, or in the exports folder without replacing anything.
#[tauri::command]
pub async fn export_model(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    data: String,
    ask: bool,
) -> Answer<Option<String>> {
    let bytes = BASE64_STANDARD.decode(data).map_err(text)?;
    let folder = home(&app)?.join("Exports");
    fs::create_dir_all(&folder).map_err(text)?;
    let path = if ask {
        let picked = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title("Exporter le personnage")
            .add_filter("Modèle 3D GLB", &["glb"])
            .set_directory(&folder)
            .set_file_name(format!("{}.glb", clean(&name)?))
            .save_file()
            .await;
        let Some(file) = picked else { return Ok(None) };
        file.path().to_path_buf()
    } else {
        unused(&folder, &clean(&name)?, "glb")
    };
    fs::write(&path, bytes).map_err(text)?;
    Ok(Some(path_text(path)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("3do-box-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn names_make_valid_files() {
        assert_eq!(clean(" Héro / n°1: \"Zoé\"... ").unwrap(), "Héro n°1 Zoé");
        assert!(clean(" ?? ").is_err());
        let dir = folder("names");
        fs::write(free(&dir, "Robot"), "").unwrap();
        assert_eq!(stem(&free(&dir, "Robot")), "Robot 2");
        assert_eq!(unused(&dir, "Robot", "glb"), dir.join("Robot.glb"));
        fs::write(dir.join("Robot.glb"), "").unwrap();
        assert_eq!(unused(&dir, "Robot", "glb"), dir.join("Robot 2.glb"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_old_character_becomes_a_project_and_loses_nothing() {
        let dir = folder("old");
        fs::create_dir_all(dir.join("history")).unwrap();
        fs::write(dir.join("character.js"), "nouveau").unwrap();
        fs::write(dir.join("front.png"), [1, 2, 3]).unwrap();
        fs::write(dir.join("history/12-character.js"), "ancien").unwrap();
        import_old(&dir).unwrap();
        import_old(&dir).unwrap();

        let projects = fs::read_dir(&dir).unwrap().flatten().filter(|e| e.path().is_file()).count();
        assert_eq!(projects, 1);
        let content = fs::read(dir.join("Mon personnage.3dobox")).unwrap();
        let project: Value = serde_json::from_slice(&content).unwrap();
        assert_eq!(project["code"], "nouveau");
        assert_eq!(project["references"]["front"], "data:image/png;base64,AQID");
        assert_eq!(project["versions"][1], json!({ "at": 12, "code": "ancien" }));
        assert!(dir.join(OLD).join("history/12-character.js").exists());
        assert!(dir.join(OLD).join("front.png").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
