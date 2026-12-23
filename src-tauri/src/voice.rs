//! The voices of Windows: they say a sentence into a sound, without playing it.

use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};

type Answer<T> = Result<T, String>;

const LONGEST: usize = 2000;

/// The voices installed on this computer.
#[tauri::command(async)]
pub fn list_voices() -> Answer<Vec<Value>> {
    #[cfg(windows)]
    return windows_voices().map_err(|e| e.message());
    #[cfg(not(windows))]
    Ok(Vec::new())
}

/// Says a sentence, and gives the sound as a WAV file in base64.
#[tauri::command(async)]
pub fn say(text: String, voice: String) -> Answer<String> {
    if text.trim().is_empty() || text.chars().count() > LONGEST {
        return Err(format!("La phrase doit avoir entre 1 et {LONGEST} caractères."));
    }
    #[cfg(windows)]
    return windows_say(&text, &voice).map(|sound| BASE64_STANDARD.encode(sound)).map_err(|e| e.message());
    #[cfg(not(windows))]
    Err(format!("La voix {voice} n’existe que sous Windows."))
}

#[cfg(windows)]
fn windows_voices() -> windows::core::Result<Vec<Value>> {
    use windows::Media::SpeechSynthesis::SpeechSynthesizer;
    SpeechSynthesizer::AllVoices()?
        .into_iter()
        .map(|v| Ok(json!({ "id": v.Id()?.to_string(), "name": v.DisplayName()?.to_string(), "language": v.Language()?.to_string() })))
        .collect()
}

#[cfg(windows)]
fn windows_say(text: &str, voice: &str) -> windows::core::Result<Vec<u8>> {
    use windows::{Media::SpeechSynthesis::SpeechSynthesizer, Storage::Streams::DataReader, core::HSTRING};
    let speaker = SpeechSynthesizer::new()?;
    for known in SpeechSynthesizer::AllVoices()? {
        if known.Id()? == voice {
            speaker.SetVoice(&known)?;
        }
    }
    let sound = speaker.SynthesizeTextToStreamAsync(&HSTRING::from(text))?.join()?;
    let size = sound.Size()? as u32;
    let reader = DataReader::CreateDataReader(&sound.GetInputStreamAt(0)?)?;
    reader.LoadAsync(size)?.join()?;
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn says_a_sentence() {
        let Some(voice) = list_voices().unwrap().into_iter().next() else { return };
        let sound = BASE64_STANDARD.decode(say("Bonjour".into(), voice["id"].as_str().unwrap().into()).unwrap()).unwrap();
        assert_eq!(&sound[..4], b"RIFF");
        assert!(sound.len() > 8000);
        assert!(say("  ".into(), String::new()).is_err());
    }
}
