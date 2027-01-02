//! The voice model manager: which models exist, where they live, and the
//! first-run download that fetches one — SHA-256-pinned, cancellable, and
//! never silent (the caller asked for it; nothing downloads on its own).
//!
//! Models live in the app data dir (`voice-models/`), device-local like the
//! custom font: never synced, never in a profile export. The hashes below are
//! the ones HuggingFace actually serves for `ggerganov/whisper.cpp`,
//! verified against its LFS object ids on 2027-01-02 (feasibility report,
//! Addendum A) — pin these, never the report's superseded §4 prefixes.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

/// The settings value (`VOICE_MODEL`) and download id of the small model.
pub const MODEL_TINY_ID: &str = "tiny.en-q5_1";
/// The settings value (`VOICE_MODEL`) and download id of the larger model.
pub const MODEL_BASE_ID: &str = "base.en-q5_1";

/// `run_download` reports this exact error when the user cancels, so the
/// service can tell a cancel from a failure.
pub const DOWNLOAD_CANCELED: &str = "The download was canceled";

#[derive(Debug, Clone, Copy)]
pub struct VoiceModel {
    pub id: &'static str,
    pub file_name: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size_bytes: u64,
    /// The size as the UI quotes it ("32 MB"), so the ask is honest.
    pub size_label: &'static str,
}

pub const MODEL_TINY: VoiceModel = VoiceModel {
    id: MODEL_TINY_ID,
    file_name: "ggml-tiny.en-q5_1.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin",
    sha256: "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b",
    size_bytes: 32_166_155,
    size_label: "32 MB",
};

pub const MODEL_BASE: VoiceModel = VoiceModel {
    id: MODEL_BASE_ID,
    file_name: "ggml-base.en-q5_1.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin",
    sha256: "4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f",
    size_bytes: 59_721_011,
    size_label: "57 MB",
};

pub const MODELS: [VoiceModel; 2] = [MODEL_TINY, MODEL_BASE];

pub fn model_by_id(id: &str) -> Option<VoiceModel> {
    MODELS.into_iter().find(|model| model.id == id)
}

pub fn model_path(dir: &Path, model: &VoiceModel) -> PathBuf {
    dir.join(model.file_name)
}

fn partial_path(dir: &Path, model: &VoiceModel) -> PathBuf {
    dir.join(format!("{}.part", model.file_name))
}

/// A model counts as downloaded only when the file is there at full size —
/// a truncated leftover from a killed download must not pass as ready (its
/// hash was verified when it landed, so size is the standing check).
pub fn model_file_ready(dir: &Path, model: &VoiceModel) -> bool {
    std::fs::metadata(model_path(dir, model))
        .map(|meta| meta.is_file() && meta.len() == model.size_bytes)
        .unwrap_or(false)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The SHA-256 of a file, read in chunks so a 57 MB model never sits in RAM.
pub fn file_sha256_hex(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path)
        .map_err(|error| format!("Could not open {}: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// Downloads `model` into `dir`, verifying its pinned SHA-256 before the
/// file takes its real name. Progress is reported as (received, total).
/// Honors `cancel` between chunks; a canceled or failed download leaves no
/// file behind that could pass as the model.
pub async fn download_model(
    client: &reqwest::Client,
    dir: &Path,
    model: &VoiceModel,
    cancel: &AtomicBool,
    progress: impl Fn(u64, u64),
) -> Result<PathBuf, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err(DOWNLOAD_CANCELED.into());
    }
    std::fs::create_dir_all(dir)
        .map_err(|error| format!("Could not create the voice model folder: {error}"))?;
    let response = client
        .get(model.url)
        .send()
        .await
        .map_err(|error| format!("Could not reach the model host: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "The model host answered {} for {}",
            response.status(),
            model.file_name
        ));
    }
    let total = response.content_length().unwrap_or(model.size_bytes);
    let partial = partial_path(dir, model);
    let outcome = stream_to_file(response, &partial, total, cancel, &progress).await;
    if let Err(error) = outcome {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err(error);
    }
    progress(total, total);
    let actual = file_sha256_hex(&partial)?;
    if actual != model.sha256 {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err(format!(
            "The downloaded {} did not match its pinned checksum, so it was deleted",
            model.file_name
        ));
    }
    let target = model_path(dir, model);
    tokio::fs::rename(&partial, &target)
        .await
        .map_err(|error| format!("Could not store the voice model: {error}"))?;
    Ok(target)
}

async fn stream_to_file(
    response: reqwest::Response,
    partial: &Path,
    total: u64,
    cancel: &AtomicBool,
    progress: &impl Fn(u64, u64),
) -> Result<(), String> {
    let mut file = tokio::fs::File::create(partial)
        .await
        .map_err(|error| format!("Could not start the model download file: {error}"))?;
    let mut received: u64 = 0;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            return Err(DOWNLOAD_CANCELED.into());
        }
        let chunk = chunk.map_err(|error| format!("The model download broke: {error}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("Could not write the model download: {error}"))?;
        received += chunk.len() as u64;
        progress(received, total);
    }
    file.flush()
        .await
        .map_err(|error| format!("Could not finish the model download file: {error}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn registry_pins_the_verified_hashes() {
        // The Addendum A hashes, typed in full a second time on purpose: a
        // typo in either copy fails this test instead of a user's download.
        assert_eq!(
            MODEL_TINY.sha256,
            "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b"
        );
        assert_eq!(
            MODEL_BASE.sha256,
            "4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f"
        );
        assert_eq!(MODEL_TINY.size_bytes, 32_166_155);
        assert_eq!(MODEL_BASE.size_bytes, 59_721_011);
        for model in MODELS {
            assert!(model.url.ends_with(model.file_name));
            assert_eq!(model_by_id(model.id).unwrap().file_name, model.file_name);
        }
        assert!(model_by_id("large.en").is_none());
    }

    #[test]
    fn sha256_matches_the_known_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn readiness_needs_the_full_file() {
        let dir = std::env::temp_dir().join(format!("flow-voice-model-{}", std::process::id()));
        let model = VoiceModel {
            id: "test",
            file_name: "model.bin",
            url: "http://127.0.0.1/",
            sha256: "",
            size_bytes: 3,
            size_label: "3 B",
        };
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!model_file_ready(&dir, &model));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(model_path(&dir, &model), b"ab").unwrap();
        assert!(!model_file_ready(&dir, &model), "a short file is not ready");
        std::fs::write(model_path(&dir, &model), b"abc").unwrap();
        assert!(model_file_ready(&dir, &model));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Serves `body` once over HTTP on a throwaway port; returns the URL.
    fn serve_once(body: &'static [u8]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 1024];
            let _ = stream.read(&mut request);
            let head = format!(
                "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(body).unwrap();
        });
        format!("http://127.0.0.1:{port}/model.bin")
    }

    fn test_model(url: String, body: &[u8], sha256: &str) -> VoiceModel {
        let _ = body;
        VoiceModel {
            id: "test",
            file_name: "model.bin",
            // Leak is fine in a test: the registry type wants &'static str.
            url: Box::leak(url.into_boxed_str()),
            sha256: Box::leak(sha256.to_string().into_boxed_str()),
            size_bytes: 11,
            size_label: "11 B",
        }
    }

    #[tokio::test]
    async fn download_verifies_and_lands_the_file() {
        let body: &'static [u8] = b"hello world";
        let model = test_model(serve_once(body), body, &sha256_hex(body));
        let dir = std::env::temp_dir().join(format!("flow-voice-dl-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cancel = AtomicBool::new(false);
        let path = download_model(&reqwest::Client::new(), &dir, &model, &cancel, |_, _| {})
            .await
            .unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), body);
        assert!(model_file_ready(&dir, &model));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn download_with_a_wrong_hash_deletes_and_fails() {
        let body: &'static [u8] = b"hello world";
        let model = test_model(serve_once(body), body, &sha256_hex(b"different bytes"));
        let dir = std::env::temp_dir().join(format!("flow-voice-dl-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cancel = AtomicBool::new(false);
        let error = download_model(&reqwest::Client::new(), &dir, &model, &cancel, |_, _| {})
            .await
            .unwrap_err();
        assert!(error.contains("checksum"), "unexpected error: {error}");
        assert!(!model_file_ready(&dir, &model));
        assert!(!partial_path(&dir, &model).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn download_canceled_before_it_starts_leaves_nothing() {
        let body: &'static [u8] = b"hello world";
        let model = test_model(serve_once(body), body, &sha256_hex(body));
        let dir = std::env::temp_dir().join(format!("flow-voice-dl-cancel-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cancel = AtomicBool::new(true);
        let error = download_model(&reqwest::Client::new(), &dir, &model, &cancel, |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(error, DOWNLOAD_CANCELED);
        assert!(!model_file_ready(&dir, &model));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
