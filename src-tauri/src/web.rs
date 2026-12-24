//! What the voice services on the internet share: the keys of the user, and the requests.

use serde_json::Value;
use std::{env, fs, path::Path};

pub type Answer<T> = Result<T, String>;

/// A key of the user: from the environment, or in development from the `.env` file of the project.
pub fn key(name: &str) -> Option<String> {
    let kept = |key: String| Some(key.trim().to_owned()).filter(|k| !k.is_empty());
    env::var(name).ok().and_then(kept).or_else(|| {
        if !cfg!(debug_assertions) {
            return None;
        }
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?.join(".env");
        read_key(&fs::read_to_string(file).ok()?, name).and_then(kept)
    })
}

fn read_key(file: &str, wanted: &str) -> Option<String> {
    file.lines().find_map(|line| {
        let (name, value) = line.trim().trim_start_matches("export ").split_once('=')?;
        (name.trim() == wanted).then(|| value.trim().trim_matches(['"', '\'']).to_owned())
    })
}

/// Asks a service, and gives the status and the content of its answer, or nothing when it does not answer.
/// `secret` is the header with the key. With a body, it is sent as JSON.
#[cfg(windows)]
pub fn ask(url: &str, secret: Option<(&str, &str)>, body: Option<&Value>) -> Option<(i32, Vec<u8>)> {
    use windows::{
        Foundation::Uri,
        Storage::Streams::{DataReader, UnicodeEncoding},
        Web::Http::{Filters::HttpBaseProtocolFilter, HttpClient, HttpMethod, HttpRequestMessage, HttpStringContent},
        core::HSTRING,
    };
    let send = || -> windows::core::Result<(i32, Vec<u8>)> {
        let filter = HttpBaseProtocolFilter::new()?;
        filter.SetAllowUI(false)?;
        // A key must not follow a redirection elsewhere.
        filter.SetAllowAutoRedirect(secret.is_none())?;
        let method = if body.is_some() { HttpMethod::Post()? } else { HttpMethod::Get()? };
        let request = HttpRequestMessage::Create(&method, &Uri::CreateUri(&HSTRING::from(url))?)?;
        let headers = request.Headers()?;
        if let Some((name, value)) = secret {
            headers.TryAppendWithoutValidation(&HSTRING::from(name), &HSTRING::from(value))?;
        }
        headers.TryAppendWithoutValidation(&HSTRING::from("Cache-Control"), &HSTRING::from("no-cache"))?;
        if let Some(body) = body {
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
    send().ok()
}

#[cfg(not(windows))]
pub fn ask(_: &str, _: Option<(&str, &str)>, _: Option<&Value>) -> Option<(i32, Vec<u8>)> {
    None
}

pub fn within(text: &str, least: usize, most: usize, what: &str) -> Answer<()> {
    if (least..=most).contains(&text.trim().chars().count()) {
        return Ok(());
    }
    Err(format!("{what} doit avoir entre {least} et {most} caractères."))
}

/// A small server on this computer that stands for a service. It gives these answers in turn, then what it was asked.
#[cfg(all(test, windows))]
pub fn stand_in(answers: impl FnOnce(&str) -> Vec<String>) -> (String, std::thread::JoinHandle<Vec<String>>) {
    use std::{io::{Read, Write}, net::TcpListener, thread};
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let home = format!("http://{}", server.local_addr().unwrap());
    let answers = answers(&home);
    let seen = thread::spawn(move || {
        let mut asked = Vec::new();
        for answer in answers {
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
    (home, seen)
}

/// An answer of that server.
#[cfg(all(test, windows))]
pub fn reply(status: &str, body: &str) -> String {
    format!("{status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_key_in_a_file() {
        let file = "# note\nOTHER=1\r\nexport ELEVENLABS_API_KEY=\"abc=1\"\r\nKIDVOICE_API_KEY = kv_live_1\n";
        assert_eq!(read_key(file, "ELEVENLABS_API_KEY").as_deref(), Some("abc=1"));
        assert_eq!(read_key(file, "KIDVOICE_API_KEY").as_deref(), Some("kv_live_1"));
        assert_eq!(read_key("ELEVENLABS_API_KEY_OLD=x", "ELEVENLABS_API_KEY"), None);
    }
}
