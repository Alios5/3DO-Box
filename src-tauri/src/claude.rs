//! Opens the Claude app with a request already written. The user reads it there and sends it.

use tauri::AppHandle;

type Answer<T> = Result<T, String>;

/// Claude cuts a longer request.
const LONGEST: usize = 14_000;

/// Everything but plain letters and digits is escaped, so that the request can't add anything to the link.
fn escaped(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => char::from(b).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn link(request: &str, folder: &str) -> String {
    format!("claude://code/new?q={}&folder={}", escaped(request), escaped(folder))
}

/// The folder where Claude works: it tells it how to reach this app.
fn workplace(app: &AppHandle) -> Answer<std::path::PathBuf> {
    // In development, the folder of the code already does.
    if cfg!(debug_assertions)
        && let Some(root) = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent()
        && root.join(".mcp.json").exists()
    {
        return Ok(root.to_path_buf());
    }
    let folder = crate::project::home(app)?;
    let file = folder.join(".mcp.json");
    if !file.exists() {
        std::fs::write(&file, include_str!("../../.mcp.json")).map_err(|e| format!("{} : {e}", file.display()))?;
    }
    Ok(folder)
}

#[tauri::command(async)]
pub fn open_claude(app: AppHandle, request: String) -> Answer<()> {
    if request.trim().is_empty() || request.chars().count() > LONGEST {
        return Err(format!("La demande doit avoir entre 1 et {LONGEST} caractères."));
    }
    let url = link(&request, &workplace(&app)?.display().to_string());
    #[cfg(windows)]
    {
        use windows::{Foundation::Uri, System::Launcher, core::HSTRING};
        let opened = Uri::CreateUri(&HSTRING::from(url)).and_then(|uri| Launcher::LaunchUriAsync(&uri)?.join());
        match opened {
            Ok(true) => Ok(()),
            _ => Err("L’app Claude ne s’est pas ouverte. Vérifie qu’elle est installée, ou copie la demande.".into()),
        }
    }
    #[cfg(not(windows))]
    Err(format!("Ouvre ce lien : {url}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_cannot_change_the_link() {
        let link = link("Été & hiver?\nfolder=C:\\ #1 «x»", "D:\\Mes projets\\3DO-Box");
        assert_eq!(
            link,
            "claude://code/new?q=%C3%89t%C3%A9%20%26%20hiver%3F%0Afolder%3DC%3A%5C%20%231%20%C2%ABx%C2%BB&folder=D%3A%5CMes%20projets%5C3DO-Box"
        );
    }
}
