//! The voices of ElevenLabs. The key stays here: the window never sees it.

use crate::web::{self, Answer, within};
use serde_json::{Value, json};

const HOME: &str = "https://api.elevenlabs.io";
const KEY: &str = "ELEVENLABS_API_KEY";
const LONGEST: usize = 2000;
/// What the voices made from a description say, to be compared. The service wants 100 characters at least.
const SAMPLE: &str = "Bonjour ! Je suis très content de te voir. Aujourd’hui, on part à l’aventure tous les deux. \
    Tu es prêt ? Alors suis-moi, et surtout, ne fais pas de bruit !";

fn key() -> Option<String> {
    web::key(KEY)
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

fn ask(home: &str, key: &str, path: &str, body: Option<Value>) -> Answer<Vec<u8>> {
    let (status, bytes) = web::ask(&format!("{home}{path}"), Some(("xi-api-key", key)), body.as_ref())
        .ok_or("ElevenLabs ne répond pas. Vérifie la connexion à internet.")?;
    if (200..300).contains(&status) { Ok(bytes) } else { Err(problem(status, &bytes)) }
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

    #[cfg(windows)]
    #[test]
    fn sends_the_key_and_reads_the_answer() {
        let (home, seen) = web::stand_in(|_| vec![web::reply("200 OK", "\u{1}\u{2}\u{3}\u{4}"), web::reply("402 Payment Required", "{}")]);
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
