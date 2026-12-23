//! The voices of ElevenLabs. The key stays here: the window never sees it.

use serde_json::{Value, json};
use std::{env, fs, path::Path};

type Answer<T> = Result<T, String>;

const HOME: &str = "https://api.elevenlabs.io";
const KEY: &str = "ELEVENLABS_API_KEY";
const LONGEST: usize = 2000;
/// What the voices made from a description say, to be compared. The service wants 100 characters at least.
const SAMPLE: &str = "Bonjour ! Je suis très content de te voir. Aujourd’hui, on part à l’aventure tous les deux. \
    Tu es prêt ? Alors suis-moi, et surtout, ne fais pas de bruit !";

/// The key of the user: from the environment, or in development from the `.env` file of the project.
fn key() -> Option<String> {
    let kept = |key: String| Some(key.trim().to_owned()).filter(|k| !k.is_empty());
    env::var(KEY).ok().and_then(kept).or_else(|| {
        if !cfg!(debug_assertions) {
            return None;
        }
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?.join(".env");
        read_key(&fs::read_to_string(file).ok()?).and_then(kept)
    })
}

fn read_key(file: &str) -> Option<String> {
    file.lines().find_map(|line| {
        let (name, value) = line.trim().trim_start_matches("export ").split_once('=')?;
        (name.trim() == KEY).then(|| value.trim().trim_matches(['"', '\'']).to_owned())
    })
}

/// What went wrong, in words that help the user.
fn problem(status: i32, body: &[u8]) -> String {
    let answer: Value = serde_json::from_slice(body).unwrap_or_default();
    let detail = &answer["detail"];
    let code = detail["status"].as_str().or(detail["code"].as_str()).unwrap_or_default();
    let said = detail["message"].as_str().or(detail.as_str()).or(detail[0]["msg"].as_str()).unwrap_or_default();
    let known = match (status, code) {
        (_, "quota_exceeded") => "Il ne reste pas assez de crédits ElevenLabs.",
        (_, "missing_permissions") => "La clé ElevenLabs n’a pas le droit de faire cela.",
        (401, _) => "ElevenLabs refuse la clé.",
        (402, _) => "Cette voix demande un abonnement ElevenLabs payant.",
        (429, _) => "ElevenLabs est occupé. Réessaie dans un moment.",
        (500.., _) => "ElevenLabs a un problème. Réessaie plus tard.",
        _ => "ElevenLabs a refusé.",
    };
    if said.is_empty() { known.into() } else { format!("{known} ({said})") }
}

/// Asks the service, and gives its answer. With a body, it is sent as JSON.
#[cfg(windows)]
fn ask(home: &str, key: &str, path: &str, body: Option<Value>) -> Answer<Vec<u8>> {
    use windows::{
        Foundation::Uri,
        Storage::Streams::{DataReader, UnicodeEncoding},
        Web::Http::{Filters::HttpBaseProtocolFilter, HttpClient, HttpMethod, HttpRequestMessage, HttpStringContent},
        core::HSTRING,
    };
    let send = || -> windows::core::Result<(i32, Vec<u8>)> {
        let filter = HttpBaseProtocolFilter::new()?;
        filter.SetAllowUI(false)?;
        // The key must not follow a redirection elsewhere.
        filter.SetAllowAutoRedirect(false)?;
        let method = if body.is_some() { HttpMethod::Post()? } else { HttpMethod::Get()? };
        let request = HttpRequestMessage::Create(&method, &Uri::CreateUri(&HSTRING::from(format!("{home}{path}")))?)?;
        let headers = request.Headers()?;
        headers.TryAppendWithoutValidation(&HSTRING::from("xi-api-key"), &HSTRING::from(key))?;
        headers.TryAppendWithoutValidation(&HSTRING::from("Cache-Control"), &HSTRING::from("no-cache"))?;
        if let Some(body) = &body {
            request.SetContent(&HttpStringContent::CreateFromStringWithEncodingAndMediaType(
                &HSTRING::from(body.to_string()),
                UnicodeEncoding::Utf8,
                &HSTRING::from("application/json"),
            )?)?;
        }
        let response = HttpClient::Create(&filter)?.SendRequestAsync(&request)?.join()?;
        let content = response.Content()?.ReadAsBufferAsync()?.join()?;
        let mut bytes = vec![0; content.Length()? as usize];
        DataReader::FromBuffer(&content)?.ReadBytes(&mut bytes)?;
        Ok((response.StatusCode()?.0, bytes))
    };
    let (status, bytes) = send().map_err(|_| "ElevenLabs ne répond pas. Vérifie la connexion à internet.")?;
    if (200..300).contains(&status) { Ok(bytes) } else { Err(problem(status, &bytes)) }
}

#[cfg(not(windows))]
fn ask(_: &str, _: &str, _: &str, _: Option<Value>) -> Answer<Vec<u8>> {
    Err("ElevenLabs n’est relié que sous Windows.".into())
}

fn call(path: &str, body: Option<Value>) -> Answer<Vec<u8>> {
    ask(HOME, &key().ok_or("ElevenLabs n’est pas connecté.")?, path, body)
}

fn read(bytes: Vec<u8>) -> Answer<Value> {
    serde_json::from_slice(&bytes).map_err(|_| "La réponse d’ElevenLabs est illisible.".into())
}

/// An identifier goes in an address: nothing else may slip in.
fn safe(id: &str) -> Answer<&str> {
    let plain = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if plain { Ok(id) } else { Err("Cette voix n’existe pas.".into()) }
}

fn within(text: &str, least: usize, most: usize, what: &str) -> Answer<()> {
    if (least..=most).contains(&text.trim().chars().count()) {
        return Ok(());
    }
    Err(format!("{what} doit avoir entre {least} et {most} caractères."))
}

/// Nothing without a key. Otherwise the credits left, if the key may read them.
#[tauri::command(async)]
pub fn eleven_account() -> Option<Value> {
    key()?;
    let account = call("/v1/user/subscription", None).and_then(read).unwrap_or_default();
    let left = account["character_limit"].as_i64().zip(account["character_count"].as_i64()).map(|(all, used)| (all - used).max(0));
    Some(json!({ "left": left }))
}

/// The voices of the account.
#[tauri::command(async)]
pub fn eleven_voices() -> Answer<Vec<Value>> {
    let answer = read(call("/v2/voices?page_size=100&include_total_count=false", None)?)?;
    Ok(voices(&answer))
}

fn voices(answer: &Value) -> Vec<Value> {
    let list = answer["voices"].as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|v| Some(json!({ "id": v["voice_id"].as_str()?, "name": v["name"].as_str()?, "made": v["category"] == "generated" })))
        .collect()
}

/// Says a sentence, and gives the sound as an MP3 file in base64. It uses credits.
#[tauri::command(async)]
pub fn eleven_say(text: String, voice: String) -> Answer<String> {
    use base64::{Engine, prelude::BASE64_STANDARD};
    within(&text, 1, LONGEST, "La phrase")?;
    let path = format!("/v1/text-to-speech/{}?output_format=mp3_44100_128", safe(&voice)?);
    call(&path, Some(json!({ "text": text.trim(), "model_id": "eleven_v4" }))).map(|sound| BASE64_STANDARD.encode(sound))
}

/// Makes a few voices from a description, to choose from. It uses credits.
#[tauri::command(async)]
pub fn eleven_design(description: String) -> Answer<Vec<Value>> {
    within(&description, 20, 1000, "La description")?;
    let answer = read(call(
        "/v1/text-to-voice/design?output_format=mp3_44100_128",
        Some(json!({ "voice_description": description.trim(), "model_id": "eleven_ttv_v4", "text": SAMPLE })),
    )?)?;
    let list = answer["previews"].as_array().map(Vec::as_slice).unwrap_or_default();
    Ok(list.iter().filter_map(|v| Some(json!({ "id": v["generated_voice_id"].as_str()?, "sound": v["audio_base_64"].as_str()? }))).collect())
}

/// Keeps one of them in the account, and gives its identifier.
#[tauri::command(async)]
pub fn eleven_keep(name: String, description: String, id: String) -> Answer<String> {
    within(&name, 1, 60, "Le nom")?;
    let body = json!({ "voice_name": name.trim(), "voice_description": description.trim(), "generated_voice_id": safe(&id)? });
    let voice = read(call("/v1/text-to-voice", Some(body))?)?;
    voice["voice_id"].as_str().map(str::to_owned).ok_or("ElevenLabs n’a pas gardé la voix.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_key_in_a_file() {
        assert_eq!(read_key("# note\nOTHER=1\r\nexport ELEVENLABS_API_KEY=\"abc=1\"\r\n").as_deref(), Some("abc=1"));
        assert_eq!(read_key("ELEVENLABS_API_KEY_OLD=x"), None);
    }

    #[test]
    fn says_what_went_wrong() {
        let quota = br#"{"detail":{"status":"quota_exceeded","message":"3 left"}}"#;
        assert_eq!(problem(401, quota), "Il ne reste pas assez de crédits ElevenLabs. (3 left)");
        assert_eq!(problem(402, b"<html>"), "Cette voix demande un abonnement ElevenLabs payant.");
        assert_eq!(problem(422, br#"{"detail":[{"msg":"too short"}]}"#), "ElevenLabs a refusé. (too short)");
        assert!(safe("../user").is_err() && safe("").is_err() && safe("JBFqnCBsd6RMkjVDRZzb").is_ok());
    }

    #[test]
    fn lists_the_voices() {
        let answer = json!({ "voices": [{ "voice_id": "a", "name": "Zoé", "category": "generated" }, { "voice_id": "b", "name": "George", "category": "premade" }, {}] });
        assert_eq!(voices(&answer), [json!({ "id": "a", "name": "Zoé", "made": true }), json!({ "id": "b", "name": "George", "made": false })]);
        assert!(voices(&json!({})).is_empty());
    }

    /// A small server on this computer stands for the service.
    #[cfg(windows)]
    #[test]
    fn sends_the_key_and_reads_the_answer() {
        use std::{io::{Read, Write}, net::TcpListener, thread};
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let home = format!("http://{}", server.local_addr().unwrap());
        let seen = thread::spawn(move || {
            let mut asked = Vec::new();
            for answer in ["200 OK\r\nContent-Length: 4\r\n\r\n\u{1}\u{2}\u{3}\u{4}", "402 Payment Required\r\nContent-Length: 2\r\n\r\n{}"] {
                let (mut stream, _) = server.accept().unwrap();
                let mut text = String::new();
                let mut part = [0; 4096];
                while !text.contains("\r\n\r\n") || (text.starts_with("POST") && !text.ends_with('}')) {
                    let n = stream.read(&mut part).unwrap();
                    text += std::str::from_utf8(&part[..n]).unwrap();
                }
                write!(stream, "HTTP/1.1 {answer}").unwrap();
                asked.push(text);
            }
            asked
        });
        assert_eq!(ask(&home, "secret", "/v1/a?b=c", Some(json!({ "text": "Été" }))).unwrap(), [1, 2, 3, 4]);
        assert!(ask(&home, "secret", "/v1/d", None).unwrap_err().contains("payant"));
        let asked = seen.join().unwrap();
        assert!(asked[0].starts_with("POST /v1/a?b=c ") && asked[0].ends_with("{\"text\":\"Été\"}"));
        assert!(asked[0].to_lowercase().contains("xi-api-key: secret") && asked[0].to_lowercase().contains("content-type: application/json"));
        assert!(asked[1].starts_with("GET /v1/d "));
    }

    /// Asks the real service, without using any credit: `cargo test real_account -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs a key and internet"]
    fn real_account() {
        println!("compte : {:?}", eleven_account());
        println!("voix : {:#?}", eleven_voices());
    }
}
