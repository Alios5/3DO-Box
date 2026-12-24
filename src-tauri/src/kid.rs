//! The voices of children of KidVoice. The key stays here: the window never sees it.

use crate::web::{self, Answer, within};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};

const HOME: &str = "https://kid-voices-ai.com";
const KEY: &str = "KIDVOICE_API_KEY";
const LONGEST: usize = 2000;
/// The service gives its voices by a hundred. It has 133 of them today.
const MOST_PAGES: usize = 10;

/// What went wrong, in words that help the user.
fn problem(status: i32, body: &[u8]) -> String {
    let answer: Value = serde_json::from_slice(body).unwrap_or_default();
    let said = answer["error"]["message"].as_str().unwrap_or_default();
    let known = match status {
        400 => "KidVoice refuse cette phrase.",
        401 => "KidVoice refuse la clé.",
        402 => "Il ne reste pas assez de crédits KidVoice.",
        403 => "Cette clé KidVoice demande un abonnement Premium.",
        409 => "KidVoice prépare encore cette phrase. Réessaie dans un moment : elle ne sera pas payée deux fois.",
        429 => "KidVoice est occupé. Réessaie dans un moment.",
        500.. => "KidVoice a un problème. Réessaie plus tard.",
        _ => "KidVoice a refusé.",
    };
    if said.is_empty() { known.into() } else { format!("{known} ({said})") }
}

fn fetch(url: &str, key: Option<&str>, body: Option<Value>) -> Answer<Vec<u8>> {
    let secret = key.map(|k| format!("Bearer {k}"));
    let (status, bytes) = web::ask(url, secret.as_deref().map(|s| ("Authorization", s)), body.as_ref())
        .ok_or("KidVoice ne répond pas. Vérifie la connexion à internet.")?;
    if (200..300).contains(&status) { Ok(bytes) } else { Err(problem(status, &bytes)) }
}

fn read(bytes: Vec<u8>) -> Answer<Value> {
    serde_json::from_slice(&bytes).map_err(|_| "La réponse de KidVoice est illisible.".into())
}

fn key() -> Answer<String> {
    web::key(KEY).ok_or("KidVoice n’est pas connecté.".into())
}

/// Nothing without a key. Otherwise the credits left, if the service says them.
#[tauri::command(async)]
pub fn kid_account() -> Option<Value> {
    let key = key().ok()?;
    let account = fetch(&format!("{HOME}/api/v1/balance"), Some(&key), None).and_then(read).unwrap_or_default();
    Some(json!({ "left": account["credits_available"].as_i64() }))
}

/// The voices of the account, then those of the service, with an example to hear in French.
#[tauri::command(async)]
pub fn kid_voices() -> Answer<Vec<Value>> {
    voices_of(HOME, &key()?)
}

fn voices_of(home: &str, key: &str) -> Answer<Vec<Value>> {
    // Without its own voices, the account still has all the others.
    let own = fetch(&format!("{home}/api/v1/my-voices"), Some(key), None).and_then(read).unwrap_or_default();
    let mut list = voices(&own, true);
    let mut from = 0;
    for _ in 0..MOST_PAGES {
        // Everyone may read this list: the key is not needed.
        let page = read(fetch(&format!("{home}/api/v1/voices?limit=100&locale=fr&offset={from}"), None, None)?)?;
        list.extend(voices(&page, false));
        match page["next_offset"].as_u64() {
            Some(next) if next > from => from = next,
            _ => break,
        }
    }
    Ok(list)
}

fn voices(answer: &Value, made: bool) -> Vec<Value> {
    let list = answer["voices"].as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter(|v| !made || v["status"].as_str().is_none_or(|s| s == "ready"))
        .filter_map(|v| {
            Some(json!({
                "id": v["id"].as_str()?, "name": v["name"].as_str()?, "made": made,
                "gender": v["gender"], "age": v["age_group"], "about": v["description"], "example": v["preview_url"],
            }))
        })
        .collect()
}

/// Downloads a sound, in base64. The key is not sent: the address may be elsewhere.
fn sound(url: &str) -> Answer<String> {
    // In the tests, the service is on this computer.
    if !url.starts_with("https://") && !(cfg!(test) && url.starts_with("http://127.0.0.1:")) {
        return Err("L’adresse de ce son n’est pas sûre.".into());
    }
    let bytes = fetch(url, None, None)?;
    if bytes.is_empty() { Err("Le son de KidVoice est vide.".into()) } else { Ok(BASE64_STANDARD.encode(bytes)) }
}

/// The example of a voice. It is free.
#[tauri::command(async)]
pub fn kid_example(url: String) -> Answer<String> {
    sound(&url)
}

/// Says a sentence, and gives the sound as an MP3 file in base64. It uses credits.
#[tauri::command(async)]
pub fn kid_say(text: String, voice: String) -> Answer<String> {
    say_at(HOME, &key()?, &text, &voice)
}

fn say_at(home: &str, key: &str, text: &str, voice: &str) -> Answer<String> {
    within(text, 1, LONGEST, "La phrase")?;
    // Asked again within 90 seconds, the same sentence is not paid twice.
    let body = json!({ "text": text.trim(), "voice_id": voice, "model": "v2", "format": "mp3" });
    let done = read(fetch(&format!("{home}/api/v1/tts"), Some(key), Some(body))?)?;
    sound(done["audio_url"].as_str().ok_or("KidVoice n’a pas donné de son.")?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_went_wrong() {
        assert_eq!(problem(402, br#"{"error":{"code":"X","message":"3 left"}}"#), "Il ne reste pas assez de crédits KidVoice. (3 left)");
        assert_eq!(problem(403, b"<html>"), "Cette clé KidVoice demande un abonnement Premium.");
        assert!(sound("http://example.com/a.mp3").is_err() && sound("file:///C:/a.mp3").is_err());
        assert!(say_at("http://127.0.0.1:1", "secret", "  ", "4").unwrap_err().contains("caractères"));
    }

    #[cfg(windows)]
    #[test]
    fn lists_every_page_of_voices() {
        let (home, seen) = web::stand_in(|_| {
            vec![
                web::reply("200 OK", r#"{"voices":[{"id":"u-1","name":"Zoé","status":"ready"},{"id":"u-2","name":"Pas prête","status":"pending"}]}"#),
                web::reply("200 OK", r#"{"next_offset":100,"voices":[{"id":"4","name":"Shy girl","gender":"girl","age_group":"3-5","preview_url":"https://a/b.mp3"}]}"#),
                web::reply("200 OK", r#"{"next_offset":null,"voices":[{"id":"6","name":"Max","gender":"boy"},{}]}"#),
            ]
        });
        let list = voices_of(&home, "secret").unwrap();
        assert_eq!(list.iter().map(|v| v["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Zoé", "Shy girl", "Max"]);
        assert!(list[0]["made"] == true && list[1]["made"] == false && list[1]["age"] == "3-5");
        let asked = seen.join().unwrap();
        assert!(asked[0].contains("Bearer secret") && !asked[1].contains("secret") && asked[2].contains("offset=100"));
    }

    #[cfg(windows)]
    #[test]
    fn says_a_sentence_without_giving_the_key_to_the_sound() {
        let (home, seen) = web::stand_in(|home| vec![web::reply("200 OK", &format!(r#"{{"audio_url":"{home}/son.mp3"}}"#)), web::reply("200 OK", "abc")]);
        assert_eq!(say_at(&home, "secret", " Été ! ", "4").unwrap(), "YWJj");
        let asked = seen.join().unwrap();
        assert!(asked[0].starts_with("POST /api/v1/tts ") && asked[0].contains("Bearer secret"));
        assert!(asked[0].contains(r#""text":"Été !""#) && asked[0].contains(r#""voice_id":"4""#) && asked[0].contains(r#""format":"mp3""#));
        assert!(asked[1].starts_with("GET /son.mp3 ") && !asked[1].contains("secret"));
    }

    /// Asks the real service, without using any credit: `cargo test real_kid -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs internet"]
    fn real_kid_account() {
        println!("compte : {:?}", kid_account());
        let list = voices_of(HOME, &key().unwrap_or_default()).unwrap();
        println!("{} voix, la première : {}", list.len(), list[0]);
        println!("exemple : {} caractères", sound(list[0]["example"].as_str().unwrap()).unwrap().len());
    }
}
