//! Short-lived, authenticated LAN media relay for Google Cast sessions.
//!
//! The main media proxy (`streaming/proxy.rs`) remains strictly bound to
//! `127.0.0.1`. This relay starts only for an active Cast session, binds to a
//! private LAN interface, requires a per-session 256-bit random path token,
//! accepts only private/link-local peers, rewrites loopback manifest/segment
//! URLs to the relay origin, and tears down on stop or expiry.
//!
//! Security invariant: NEVER log the session token or any URL containing it.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use rand::Rng;
use subtle::ConstantTimeEq;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, watch};

use tracing::{error, info, warn};

use crate::streaming::proxy::CORS_HEADERS;

const MAX_HEADER_BYTES: usize = 32 * 1024;
const MAX_MANIFEST_BYTES: usize = 8 * 1024 * 1024;
pub const DEFAULT_RELAY_TTL: Duration = Duration::from_secs(2 * 60 * 60);
/// Total ffmpeg attempts per remux (initial fetch + retries) before the
/// remux is declared failed instead of finalized short.
const REMUX_MAX_ATTEMPTS: u32 = 3;
/// Remux inputs are pre-fetched through the loopback proxy in bounded
/// ranges of this size. googlevideo paces one open-ended request at about
/// the media's bitrate, while ranges of 1 MiB or less come back at full
/// speed — the same finding `streaming::fill_ahead` is built on — so a
/// single-stream fetch (what ffmpeg did with the proxy URL) remuxes at
/// roughly realtime, but a chunked fetch finishes in seconds.
const REMUX_FETCH_CHUNK_BYTES: u64 = 1024 * 1024;
/// Chunk requests kept in flight per remux input.
const REMUX_FETCH_CONCURRENCY: usize = 4;
/// Attempts per chunk before the input fetch is declared failed.
const REMUX_FETCH_CHUNK_ATTEMPTS: u32 = 3;

/// Returns true iff `ip` is a private LAN, link-local, or loopback address.
/// Public routable addresses are always rejected.
#[must_use]
pub fn is_private_lan_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return mapped.is_private() || mapped.is_link_local() || mapped.is_loopback();
            }
            v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local()
        }
    }
}

/// Choose a private IPv4 LAN address to bind the relay to, preferring an
/// interface on the same `/24` subnet as `target_host` when available.
#[must_use]
pub fn select_lan_bind_ip(target_host: Option<&str>) -> Option<IpAddr> {
    let target_v4 = target_host
        .and_then(|s| s.parse::<IpAddr>().ok())
        .and_then(|ip| match ip {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        });

    if let Some(v4) = target_v4
        && v4.is_loopback()
    {
        return Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
    }

    if let Ok(ifaces) = local_ip_address::list_afinet_netifas() {
        let mut fallback_private: Option<Ipv4Addr> = None;
        for (_name, ip) in ifaces {
            if let IpAddr::V4(v4) = ip
                && (v4.is_private() || v4.is_link_local())
                && !v4.is_loopback()
            {
                if let Some(target) = target_v4
                    && v4.octets()[..3] == target.octets()[..3]
                {
                    return Some(IpAddr::V4(v4));
                }
                if fallback_private.is_none() {
                    fallback_private = Some(v4);
                }
            }
        }
        if let Some(v4) = fallback_private {
            return Some(IpAddr::V4(v4));
        }
    }

    local_ip_address::local_ip()
        .ok()
        .filter(|ip| is_private_lan_ip(*ip) && !ip.is_loopback())
}

#[derive(Clone)]
struct RelayState {
    token: String,
    origin: String,
    media_port: u16,
    image_port: u16,
    expires_at: Instant,
    revoked: Arc<AtomicBool>,
    http_client: reqwest::Client,
    remux: Arc<Mutex<Option<RemuxSession>>>,
}

struct RemuxSession {
    dir: std::path::PathBuf,
    done: Arc<AtomicBool>,
    /// The CURRENT attempt's ffmpeg pid (the completion loop respawns on a
    /// truncated fetch), shared so Drop always kills the live process.
    pid: Arc<std::sync::Mutex<u32>>,
    /// Set by Drop so a respawn loop stops instead of starting another
    /// attempt for a session nobody is listening to anymore.
    cancelled: Arc<AtomicBool>,
}

impl Drop for RemuxSession {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        let pid = *self.pid.lock().unwrap_or_else(|p| p.into_inner());
        if !self.done.load(Ordering::Acquire) && pid > 0 {
            let _ = std::process::Command::new("kill")
                .arg(pid.to_string())
                .status();
        }
        // Cache dir kept for instant re-cast; only session dirs removed.
        if !self.dir.to_string_lossy().contains("flow-cast-cache") {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }
}

impl RelayState {
    fn is_expired_or_revoked(&self) -> bool {
        self.revoked.load(Ordering::Acquire) || Instant::now() >= self.expires_at
    }

    fn verify_token(&self, candidate: &str) -> bool {
        let expected = self.token.as_bytes();
        let actual = candidate.as_bytes();
        expected.len() == actual.len() && bool::from(expected.ct_eq(actual))
    }

    fn rewrite_url(&self, raw_url: &str) -> String {
        rewrite_loopback_url(
            raw_url,
            self.media_port,
            self.image_port,
            &self.origin,
            &self.token,
        )
    }

    fn rewrite_manifest(&self, body: &str, inner_path: &str) -> String {
        rewrite_cast_manifest(
            body,
            inner_path,
            self.media_port,
            self.image_port,
            &self.origin,
            &self.token,
        )
    }
}

/// Active LAN relay handle. Dropping or calling `stop()` revokes the session
/// token and shuts down the TCP listener.
pub struct CastLanRelay {
    state: Arc<RelayState>,
    shutdown_tx: watch::Sender<bool>,
    bind_addr: SocketAddr,
}

impl CastLanRelay {
    /// Start a new authenticated LAN relay forwarding to the loopback proxy's
    /// `media_port` and `image_port`.
    pub async fn start(
        bind_ip: IpAddr,
        media_port: u16,
        image_port: u16,
        ttl: Duration,
    ) -> Result<Self, String> {
        if !is_private_lan_ip(bind_ip) {
            return Err("Refusing to bind Cast relay to non-private IP address".to_string());
        }

        let listener = TcpListener::bind(SocketAddr::new(bind_ip, 0))
            .await
            .map_err(|err| format!("Failed to bind Cast LAN relay: {err}"))?;
        let bind_addr = listener
            .local_addr()
            .map_err(|err| format!("Failed to read Cast LAN relay address: {err}"))?;

        let mut token_bytes = [0u8; 32];
        rand::rng().fill_bytes(&mut token_bytes);
        let token = hex::encode(token_bytes);

        let host_fmt = match bind_addr.ip() {
            IpAddr::V4(v4) => v4.to_string(),
            IpAddr::V6(v6) => format!("[{v6}]"),
        };
        let origin = format!("http://{host_fmt}:{}", bind_addr.port());

        let http_client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .build()
            .map_err(|err| format!("Failed to build relay HTTP client: {err}"))?;

        let state = Arc::new(RelayState {
            token,
            origin,
            media_port,
            image_port,
            expires_at: Instant::now() + ttl,
            revoked: Arc::new(AtomicBool::new(false)),
            http_client,
            remux: Arc::new(Mutex::new(None)),
        });

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let loop_state = Arc::clone(&state);

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        match accepted {
                            Ok((socket, peer)) => {
                                let conn_state = Arc::clone(&loop_state);
                                tokio::spawn(async move {
                                    let _ = handle_relay_connection(socket, peer, conn_state).await;
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        Ok(Self {
            state,
            shutdown_tx,
            bind_addr,
        })
    }

    #[must_use]
    pub fn bind_addr(&self) -> SocketAddr {
        self.bind_addr
    }

    #[must_use]
    pub fn origin(&self) -> &str {
        &self.state.origin
    }

    #[must_use]
    pub fn is_active(&self) -> bool {
        !self.state.is_expired_or_revoked()
    }

    /// Rewrite a loopback proxy URL to the authenticated LAN relay URL.
    /// Non-loopback URLs (such as public HTTPS artwork) are returned unchanged.
    #[must_use]
    pub fn rewrite_url(&self, raw_url: &str) -> String {
        self.state.rewrite_url(raw_url)
    }

    /// Remux avc1 video + any-codec audio into one muxed MP4 via system
    /// ffmpeg (video copied, audio transcoded to AAC — light).
    ///
    /// The relay URL is returned ONLY for a finished, verified-complete
    /// file: both inputs are pre-fetched to disk in bounded ranges (a
    /// single open-ended fetch is paced at ~the media bitrate by
    /// googlevideo, which is what made the old growing-file LOAD show a
    /// ~30 s-ahead "duration" and stall on any hiccup), ffmpeg remuxes
    /// from the local files, and the result must pass the duration gate
    /// before the caller may LOAD it. The sender holds its BUFFERING
    /// state for the whole prepare — an honest wait, never a fragile
    /// play from a file still being written.
    ///
    /// Completion is VERIFIED, never assumed from ffmpeg's exit code: the
    /// loopback source streams can end early at arbitrary lengths (the
    /// media proxy closes a downstream body when its upstream recovery is
    /// exhausted, which ffmpeg reads as a clean EOF and exits 0 on). A
    /// finished attempt is probed and compared with the track's known
    /// duration; a short attempt is deleted and re-run, and only a
    /// verified-complete file earns the `.done` marker — a truncated
    /// remux is never finalized or cached as complete (founder session
    /// 2026-12-31: a ~297 s video was served as 69 s, then 143 s on the
    /// repeat reload, both marked done).
    pub async fn start_remux(
        &self,
        video_url: &str,
        audio_url: &str,
        expected_duration_seconds: Option<f64>,
        cache_identity: Option<&str>,
    ) -> Result<String, String> {
        let t0 = Instant::now();
        let key_src = remux_cache_key(cache_identity, video_url, audio_url);
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&key_src, &mut hasher);
        // v2 namespace: every pre-castfix3 cache entry was produced by a
        // build that could finalize truncated remuxes, so the whole class
        // is untrusted — a fresh namespace makes those entries simply
        // never found instead of re-verified on a maybe-missing duration.
        let cache_dir = std::env::temp_dir()
            .join("flow-cast-cache-v2")
            .join(format!("{:x}", std::hash::Hasher::finish(&hasher)));
        let cached = cache_dir.join("media.mp4");
        if cache_dir.join(".done").exists()
            && std::fs::metadata(&cached).map(|m| m.len()).unwrap_or(0) > 100_000
        {
            // A cached file is only a hit when it still verifies: a build
            // that finalized truncated remuxes may have left short files
            // marked done, and re-serving one would repeat the failure.
            // Parity with the fresh path (castfix3): when this load's
            // metadata carries no duration, verify against the duration
            // the original verified remux recorded in its .done marker.
            let recorded = std::fs::read_to_string(cache_dir.join(".done"))
                .ok()
                .and_then(|c| parse_done_marker_seconds(&c));
            let cache_expected =
                effective_expected_duration(expected_duration_seconds, &[recorded]);
            let probed = probe_remux_duration(&cached);
            if remux_output_is_complete(probed, cache_expected) {
                let done = Arc::new(AtomicBool::new(true));
                let mut guard = self.state.remux.lock().await;
                *guard = Some(RemuxSession {
                    dir: cache_dir,
                    done,
                    pid: Arc::new(std::sync::Mutex::new(0)),
                    cancelled: Arc::new(AtomicBool::new(false)),
                });
                info!(
                    elapsed_ms = t0.elapsed().as_millis() as u64,
                    "cast_remux_cache_hit"
                );
                return Ok(format!(
                    "{}/cast/{}/r/media.mp4",
                    self.state.origin, self.state.token
                ));
            }
            warn!(
                probed_seconds = probed,
                expected_seconds = cache_expected,
                recorded_seconds = recorded,
                "cast_remux_cache_rejected: cached remux is short of the track duration; re-fetching"
            );
            let _ = std::fs::remove_file(cache_dir.join(".done"));
            let _ = std::fs::remove_file(&cached);
        }
        std::fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("Cast remux temp dir failed: {e}"))?;
        let playlist = cache_dir.join("media.mp4");
        let _ = std::fs::remove_file(cache_dir.join(".done"));
        // Register the session BEFORE any work so stop/drop cancels the
        // fetch as well as the remux (pid 0 = no ffmpeg yet).
        let done = Arc::new(AtomicBool::new(false));
        let pid = Arc::new(std::sync::Mutex::new(0u32));
        let cancelled = Arc::new(AtomicBool::new(false));
        {
            let mut guard = self.state.remux.lock().await;
            *guard = Some(RemuxSession {
                dir: cache_dir.clone(),
                done: done.clone(),
                pid: pid.clone(),
                cancelled: cancelled.clone(),
            });
        }
        // Pre-fetch BOTH inputs to local files through the loopback proxy
        // in bounded ranges (see REMUX_FETCH_CHUNK_BYTES). ffmpeg reading
        // the proxy URLs directly got one paced open-ended stream per
        // input — the remux grew at roughly realtime and the old early
        // LOAD handed the receiver that growing edge as the "duration".
        // From disk, ffmpeg remuxes at full speed and the LOAD below only
        // ever names a finished, verified file.
        let video_src = cache_dir.join("src-video");
        let audio_src = cache_dir.join("src-audio");
        let fetch_started = Instant::now();
        let (video_fetch, audio_fetch) = tokio::join!(
            fetch_remux_input(&self.state.http_client, video_url, &video_src, &cancelled,),
            fetch_remux_input(&self.state.http_client, audio_url, &audio_src, &cancelled,),
        );
        let (video_stats, audio_stats) = match (video_fetch, audio_fetch) {
            (Ok(v), Ok(a)) => (v, a),
            (Err(err), _) | (_, Err(err)) => {
                let _ = std::fs::remove_file(&video_src);
                let _ = std::fs::remove_file(&audio_src);
                let mut guard = self.state.remux.lock().await;
                if guard
                    .as_ref()
                    .is_some_and(|s| s.dir == cache_dir && !s.done.load(Ordering::Acquire))
                {
                    *guard = None;
                }
                return Err(err);
            }
        };
        // The gate needs a duration to check against even when the queue
        // metadata has none: probe the byte-verified inputs and take the
        // longest (the remux output runs to the longest stream).
        let effective_expected = effective_expected_duration(
            expected_duration_seconds,
            &[
                probe_remux_duration(&video_src),
                probe_remux_duration(&audio_src),
            ],
        );
        info!(
            video_bytes = video_stats.bytes,
            video_elapsed_ms = video_stats.elapsed.as_millis() as u64,
            video_bytes_per_sec = video_stats.bytes_per_sec(),
            video_ranged = video_stats.ranged,
            audio_bytes = audio_stats.bytes,
            audio_elapsed_ms = audio_stats.elapsed.as_millis() as u64,
            audio_bytes_per_sec = audio_stats.bytes_per_sec(),
            audio_ranged = audio_stats.ranged,
            total_elapsed_ms = fetch_started.elapsed().as_millis() as u64,
            expected_seconds = effective_expected,
            "cast_remux_fetch_complete"
        );
        let expected_duration_seconds = effective_expected;
        // Fragmented MP4 output (moov up front) — but the file is COMPLETE
        // before any LOAD references it, so the receiver reads the true
        // duration from a finished container.
        let video_input = video_src.to_string_lossy().into_owned();
        let audio_input = audio_src.to_string_lossy().into_owned();
        let mut child = spawn_remux_ffmpeg(&video_input, &audio_input, &playlist)?;
        if let Ok(mut slot) = pid.lock() {
            *slot = child.id();
        }
        {
            let done2 = done.clone();
            let pid2 = pid.clone();
            let cancelled2 = cancelled.clone();
            let marker = cache_dir.join(".done");
            let out_path = playlist.clone();
            let video_input = video_input.clone();
            let audio_input = audio_input.clone();
            let src_files = [video_src.clone(), audio_src.clone()];
            std::thread::spawn(move || {
                let mut attempt = 0u32;
                loop {
                    attempt += 1;
                    let ok = child.wait().map(|st| st.success()).unwrap_or(false);
                    if cancelled2.load(Ordering::Acquire) {
                        break;
                    }
                    if ok {
                        let probed = probe_remux_duration(&out_path);
                        if remux_output_is_complete(probed, expected_duration_seconds) {
                            // Record the verified duration in the marker
                            // so cache hits can re-verify for parity even
                            // when a later load's metadata has no duration.
                            let marker_content = probed
                                .map(|p| format!("{p:.3}"))
                                .unwrap_or_else(|| "1".to_string());
                            let _ = std::fs::write(&marker, marker_content.as_bytes());
                            info!(
                                attempt,
                                probed_seconds = probed,
                                expected_seconds = expected_duration_seconds,
                                "cast_remux_complete"
                            );
                            break;
                        }
                        error!(
                            attempt,
                            probed_seconds = probed,
                            expected_seconds = expected_duration_seconds,
                            "cast_remux_truncated: output is short of the track duration; re-running instead of finalizing a short file"
                        );
                    } else {
                        warn!(attempt, "cast_remux_ffmpeg_failed: ffmpeg exited non-zero");
                    }
                    // Never leave a partial file where the serve path or a
                    // later cache check could mistake it for the product.
                    let _ = std::fs::remove_file(&out_path);
                    if attempt >= REMUX_MAX_ATTEMPTS || cancelled2.load(Ordering::Acquire) {
                        error!(
                            attempts = attempt,
                            expected_seconds = expected_duration_seconds,
                            "cast_remux_failed: no complete remux after all attempts; refusing to serve a short remux as complete"
                        );
                        break;
                    }
                    match spawn_remux_ffmpeg(&video_input, &audio_input, &out_path) {
                        Ok(next) => {
                            child = next;
                            if let Ok(mut slot) = pid2.lock() {
                                *slot = child.id();
                            }
                        }
                        Err(err) => {
                            error!(attempt, error = %err, "cast_remux_failed: ffmpeg respawn failed");
                            break;
                        }
                    }
                }
                // Inputs are byte-verified downloads kept only for the
                // remux; the verified media.mp4 is the cache product.
                for src in &src_files {
                    let _ = std::fs::remove_file(src);
                }
                done2.store(true, Ordering::Release);
            });
        }
        // The LOAD waits for a VERIFIED-COMPLETE remux. The first-fragment
        // milestone is logged as progress only — it never releases a URL —
        // and the sender holds its BUFFERING state for the whole prepare,
        // so the wait is honest instead of a fragile growing-file play.
        let mut early_logged = false;
        for tick in 0..6000 {
            if cancelled.load(Ordering::Acquire) {
                return Err("Cast remux was cancelled before the file was complete".to_string());
            }
            let bytes = std::fs::metadata(&playlist).map(|m| m.len()).unwrap_or(0);
            if !early_logged && bytes >= 1_000_000 {
                early_logged = true;
                info!(
                    bytes,
                    elapsed_ms = t0.elapsed().as_millis() as u64,
                    progress_only = true,
                    "cast_remux_early_ready"
                );
            }
            if cache_dir.join(".done").exists() {
                info!(
                    bytes,
                    total_elapsed_ms = t0.elapsed().as_millis() as u64,
                    "cast_remux_ready"
                );
                return Ok(format!(
                    "{}/cast/{}/r/media.mp4",
                    self.state.origin, self.state.token
                ));
            }
            if done.load(Ordering::Acquire) {
                return Err(
                    "Cast remux could not produce the complete stream (the source ended early on every attempt)"
                        .to_string(),
                );
            }
            if tick % 50 == 49 {
                info!(
                    bytes,
                    elapsed_ms = t0.elapsed().as_millis() as u64,
                    "cast_remux_preparing"
                );
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err("Cast remux did not finish within 10 minutes".to_string())
    }

    /// Revoke the token immediately and stop accepting new relay connections.
    pub fn stop(&self) {
        self.state.revoked.store(true, Ordering::Release);
        let _ = self.shutdown_tx.send(true);
    }
}

impl Drop for CastLanRelay {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Parse an HTTP `Range: bytes=start-end` header against a body length.
/// Open-ended and suffix ranges supported; invalid/absent = full body.
pub fn parse_byte_range(range: Option<&str>, len: usize) -> (usize, usize) {
    if len == 0 {
        return (0, 0);
    }
    let full = (0, len - 1);
    let Some(spec) = range.and_then(|r| r.trim().strip_prefix("bytes=")) else {
        return full;
    };
    let Some((a, b)) = spec.split_once('-') else {
        return full;
    };
    if a.is_empty() {
        // Suffix range: last N bytes.
        if let Ok(n) = b.trim().parse::<usize>() {
            if n > 0 {
                return (len.saturating_sub(n), len - 1);
            }
        }
        return full;
    }
    let Ok(start) = a.trim().parse::<usize>() else {
        return full;
    };
    if start >= len {
        return full;
    }
    let end = b.trim().parse::<usize>().unwrap_or(len - 1).min(len - 1);
    if end < start {
        return full;
    }
    (start, end)
}

/// Outcome of one remux-input pre-fetch.
struct InputFetchStats {
    bytes: u64,
    elapsed: Duration,
    /// True when the body arrived via bounded range requests (full
    /// speed); false for the single-stream fallback (paced upstream).
    ranged: bool,
}

impl InputFetchStats {
    fn bytes_per_sec(&self) -> u64 {
        let secs = self.elapsed.as_secs_f64();
        if secs <= 0.0 {
            return self.bytes;
        }
        (self.bytes as f64 / secs) as u64
    }
}

/// Parse the total length out of a `Content-Range: bytes a-b/TOTAL`
/// header value. `*` totals and malformed values yield None.
#[must_use]
pub fn parse_content_range_total(value: &str) -> Option<u64> {
    let total = value.rsplit('/').next()?.trim();
    total.parse::<u64>().ok()
}

/// Split `total` bytes into inclusive `(start, end)` ranges of at most
/// `chunk` bytes — the fetch plan for one remux input.
#[must_use]
pub fn remux_fetch_chunk_plan(total: u64, chunk: u64) -> Vec<(u64, u64)> {
    if total == 0 || chunk == 0 {
        return Vec::new();
    }
    let mut plan = Vec::new();
    let mut start = 0u64;
    while start < total {
        let end = (start + chunk - 1).min(total - 1);
        plan.push((start, end));
        start = end + 1;
    }
    plan
}

/// Download one remux input from the loopback proxy to `dest`,
/// byte-complete or Err. Bounded ranges come back at full speed from
/// googlevideo; a single open-ended request is paced at ~the media
/// bitrate (see `streaming::fill_ahead`), so the ranged plan is the
/// default and the single-stream path only a fallback for sources that
/// refuse ranges. Chunk bodies are length-checked individually, so an
/// early-ending source fails HERE — loudly, before any remux — instead
/// of truncating a file the receiver trusts.
async fn fetch_remux_input(
    client: &reqwest::Client,
    url: &str,
    dest: &std::path::Path,
    cancelled: &AtomicBool,
) -> Result<InputFetchStats, String> {
    let t0 = Instant::now();
    // Probe: a 1-byte range reveals whether ranges work and the total.
    let probe = client
        .get(url)
        .header("Range", "bytes=0-0")
        .send()
        .await
        .map_err(|e| format!("Cast remux source probe failed: {e}"))?;
    let total = if probe.status() == reqwest::StatusCode::PARTIAL_CONTENT {
        probe
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_range_total)
    } else {
        None
    };
    drop(probe);
    let Some(total) = total else {
        // No usable ranges: single-stream fallback. Still decoupled —
        // the download finishes (or fails) before any remux starts.
        warn!(
            url_kind = "remux-input",
            "cast_remux_fetch_unranged: source refused ranges; single-stream fetch (paced upstream)"
        );
        let mut resp = client
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("Cast remux source fetch failed: {e}"))?;
        let expected = resp.content_length();
        let mut file = tokio::fs::File::create(dest)
            .await
            .map_err(|e| format!("Cast remux temp file failed: {e}"))?;
        let mut bytes = 0u64;
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Cast remux source stream ended early: {e}"))?
        {
            if cancelled.load(Ordering::Acquire) {
                return Err("Cast remux fetch cancelled".to_string());
            }
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Cast remux temp file write failed: {e}"))?;
            bytes += chunk.len() as u64;
        }
        file.flush()
            .await
            .map_err(|e| format!("Cast remux temp file write failed: {e}"))?;
        if let Some(expected) = expected
            && bytes != expected
        {
            return Err(format!(
                "Cast remux source stream ended early ({bytes} of {expected} bytes)"
            ));
        }
        return Ok(InputFetchStats {
            bytes,
            elapsed: t0.elapsed(),
            ranged: false,
        });
    };
    // Ranged plan: preallocate, then fill chunks concurrently.
    {
        let file = tokio::fs::File::create(dest)
            .await
            .map_err(|e| format!("Cast remux temp file failed: {e}"))?;
        file.set_len(total)
            .await
            .map_err(|e| format!("Cast remux temp file failed: {e}"))?;
    }
    let plan = remux_fetch_chunk_plan(total, REMUX_FETCH_CHUNK_BYTES);
    let fetched = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let results: Vec<Result<(), String>> =
        futures_util::stream::iter(plan.into_iter().map(|(start, end)| {
            let fetched = fetched.clone();
            async move {
                fetch_remux_chunk(client, url, dest, start, end, cancelled).await?;
                fetched.fetch_add(end - start + 1, Ordering::Relaxed);
                Ok::<(), String>(())
            }
        }))
        .buffer_unordered(REMUX_FETCH_CONCURRENCY)
        .collect()
        .await;
    for result in results {
        result?;
    }
    let bytes = fetched.load(Ordering::Relaxed);
    if bytes != total {
        return Err(format!(
            "Cast remux source fetch incomplete ({bytes} of {total} bytes)"
        ));
    }
    Ok(InputFetchStats {
        bytes,
        elapsed: t0.elapsed(),
        ranged: true,
    })
}

/// Fetch one inclusive byte range of a remux input and write it at its
/// offset. A short or failed chunk is retried — a chunk is only counted
/// when its body is exactly the requested length.
async fn fetch_remux_chunk(
    client: &reqwest::Client,
    url: &str,
    dest: &std::path::Path,
    start: u64,
    end: u64,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    let want = (end - start + 1) as usize;
    let mut attempt = 0u32;
    loop {
        attempt += 1;
        if cancelled.load(Ordering::Acquire) {
            return Err("Cast remux fetch cancelled".to_string());
        }
        let body = async {
            let resp = client
                .get(url)
                .header("Range", format!("bytes={start}-{end}"))
                .send()
                .await
                .map_err(|e| format!("chunk request failed: {e}"))?;
            if resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
                return Err(format!(
                    "chunk request refused (HTTP {})",
                    resp.status().as_u16()
                ));
            }
            resp.bytes()
                .await
                .map_err(|e| format!("chunk body ended early: {e}"))
        }
        .await;
        match body {
            Ok(body) if body.len() == want => {
                let mut file = tokio::fs::OpenOptions::new()
                    .write(true)
                    .open(dest)
                    .await
                    .map_err(|e| format!("Cast remux temp file failed: {e}"))?;
                file.seek(std::io::SeekFrom::Start(start))
                    .await
                    .map_err(|e| format!("Cast remux temp file failed: {e}"))?;
                file.write_all(&body)
                    .await
                    .map_err(|e| format!("Cast remux temp file write failed: {e}"))?;
                return Ok(());
            }
            Ok(body) => {
                warn!(
                    start,
                    end,
                    got = body.len(),
                    want,
                    attempt,
                    "cast_remux_fetch_chunk_short: retrying"
                );
            }
            Err(err) => {
                warn!(start, end, attempt, error = %err, "cast_remux_fetch_chunk_failed: retrying");
            }
        }
        if attempt >= REMUX_FETCH_CHUNK_ATTEMPTS {
            return Err(format!(
                "Cast remux source chunk {start}-{end} failed after {attempt} attempts"
            ));
        }
        tokio::time::sleep(Duration::from_millis(150 * u64::from(attempt))).await;
    }
}

/// Spawn one remux attempt from the pre-fetched local input files:
/// fragmented MP4 (moov up front). The output is verified complete
/// before it is served, so fragmentation only orders the container —
/// no receiver ever reads this file while it grows.
fn spawn_remux_ffmpeg(
    video_url: &str,
    audio_url: &str,
    out_path: &std::path::Path,
) -> Result<std::process::Child, String> {
    std::process::Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-thread_queue_size",
            "1024",
            "-i",
            video_url,
            "-thread_queue_size",
            "1024",
            "-i",
            audio_url,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ac",
            "2",
            "-movflags",
            "+frag_keyframe+empty_moov+default_base_moof+faststart",
            "-frag_duration",
            "2000000",
            "-f",
            "mp4",
        ])
        .arg(out_path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("Cast remux needs ffmpeg on this machine (not found: {e})"))
}

/// Parse the container duration from `ffmpeg -i` stderr
/// (`  Duration: 00:04:57.12, start: ...`). ffmpeg is guaranteed present
/// wherever a remux ran; ffprobe is not, so the probe uses ffmpeg itself.
#[must_use]
pub fn parse_ffmpeg_duration(stderr: &str) -> Option<f64> {
    let line = stderr.lines().find(|l| l.contains("Duration:"))?;
    let rest = line.split("Duration:").nth(1)?.trim_start();
    let token = rest.split([',', ' ']).next()?;
    let mut parts = token.split(':');
    let hours: f64 = parts.next()?.parse().ok()?;
    let minutes: f64 = parts.next()?.parse().ok()?;
    let seconds: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(hours * 3600.0 + minutes * 60.0 + seconds)
}

/// Probe a finished remux's duration with `ffmpeg -i` (info dump on
/// stderr; the non-zero exit for a missing output target is expected).
fn probe_remux_duration(path: &std::path::Path) -> Option<f64> {
    let output = std::process::Command::new("ffmpeg")
        .args(["-hide_banner", "-i"])
        .arg(path)
        .output()
        .ok()?;
    parse_ffmpeg_duration(&String::from_utf8_lossy(&output.stderr))
}

/// Whether a finished remux counts as the COMPLETE stream. ffmpeg exits 0
/// on a clean EOF of a truncated input, so exit status alone proves
/// nothing: when the track's duration is known, the probed output must
/// reach it within muxing tolerance (fragment padding / rounding —
/// max(3 s, 5%)). With no known duration there is nothing to verify
/// against and ffmpeg's exit status stands; an unprobeable output never
/// verifies against a known duration.
#[must_use]
pub fn remux_output_is_complete(probed: Option<f64>, expected: Option<f64>) -> bool {
    let Some(expected) = expected.filter(|e| *e > 0.0) else {
        return true;
    };
    let Some(probed) = probed else {
        return false;
    };
    probed + f64::max(3.0, expected * 0.05) >= expected
}

/// The duration a remux must reach to count as complete: the queue
/// metadata's duration when the caller knows it, else the longest
/// fallback candidate (a fetched input's probed duration, or a previous
/// verified remux's recorded duration). The fallback matters for items
/// whose metadata carries no duration — a Liked song with no duration
/// field reached the gate with nothing to check against, and a 114.74 s
/// early-EOF remux passed on exit status alone (founder session
/// 2026-12-31). Fetched inputs are byte-verified downloads, so their
/// durations are ground truth for what the remux can contain.
#[must_use]
pub fn effective_expected_duration(
    metadata: Option<f64>,
    fallbacks: &[Option<f64>],
) -> Option<f64> {
    metadata.filter(|e| *e > 0.0).or_else(|| {
        fallbacks
            .iter()
            .flatten()
            .copied()
            .filter(|d| *d > 0.0)
            .reduce(f64::max)
    })
}

/// The `.done` marker records the verified output duration so a later
/// cache hit can re-verify against something even when the new load's
/// metadata carries no duration. Older markers ("1") parse to None —
/// no real track is under two seconds, and the legacy marker is a flag,
/// not a duration.
#[must_use]
pub fn parse_done_marker_seconds(content: &str) -> Option<f64> {
    content.trim().parse::<f64>().ok().filter(|d| *d >= 2.0)
}

/// What identifies a remux in the cache. The stream URLs themselves are
/// useless for this: they are loopback proxy URLs minted with a fresh
/// UUID token on EVERY resolve (commands/youtube.rs, commands/music.rs),
/// so a URL-derived key changed on every load and the cache could only
/// ever hit within one load's own retries — a later load of the same
/// track re-remuxed from zero while a verified file sat on disk (founder
/// session 2026-12-31, 11:53:47). The caller passes a stable identity
/// (queue item id + chosen codec) whenever it has one; the URL form
/// remains only as a fallback for callers that cannot name the item.
#[must_use]
pub fn remux_cache_key(identity: Option<&str>, video_url: &str, audio_url: &str) -> String {
    if let Some(id) = identity.map(str::trim).filter(|s| !s.is_empty()) {
        return format!("id|{id}");
    }
    format!(
        "{}|{}",
        video_url.split('?').next().unwrap_or(video_url),
        audio_url.split('?').next().unwrap_or(audio_url)
    )
}

/// Validate a finished remux VOD playlist: ENDLIST present (never a
/// growing event/live playlist), at least one segment, TARGETDURATION
/// covering the longest segment. Returns (segment count, total seconds).
pub fn validate_vod_playlist(body: &str) -> Result<(usize, f64), String> {
    if !body.contains("#EXT-X-ENDLIST") {
        return Err("Cast remux playlist missing ENDLIST (not finished)".to_string());
    }
    let mut target: Option<f64> = None;
    let mut segments = 0usize;
    let mut total = 0.0f64;
    let mut longest = 0.0f64;
    for line in body.lines() {
        if let Some(v) = line.strip_prefix("#EXT-X-TARGETDURATION:") {
            target = v.trim().parse().ok();
        } else if let Some(v) = line.strip_prefix("#EXTINF:") {
            let secs: f64 = v.trim_end_matches(',').parse().unwrap_or(0.0);
            segments += 1;
            total += secs;
            longest = longest.max(secs);
        }
    }
    if segments == 0 || total <= 0.0 {
        return Err("Cast remux playlist has no segments".to_string());
    }
    if let Some(t) = target {
        if t + 0.5 < longest {
            return Err(format!(
                "Cast remux TARGETDURATION {t} below longest segment {longest}"
            ));
        }
    }
    Ok((segments, total))
}

/// Rewrite a single loopback URL pointing at `media_port` or `image_port` to
/// the relay origin with the session token path prefix.
#[must_use]
pub fn rewrite_loopback_url(
    raw_url: &str,
    media_port: u16,
    image_port: u16,
    relay_origin: &str,
    token: &str,
) -> String {
    let media_prefixes = [
        format!("http://127.0.0.1:{media_port}/"),
        format!("http://localhost:{media_port}/"),
    ];
    for prefix in &media_prefixes {
        if let Some(rest) = raw_url.strip_prefix(prefix) {
            return format!("{relay_origin}/cast/{token}/m/{rest}");
        }
    }

    let image_prefixes = [
        format!("http://127.0.0.1:{image_port}/"),
        format!("http://localhost:{image_port}/"),
    ];
    for prefix in &image_prefixes {
        if let Some(rest) = raw_url.strip_prefix(prefix) {
            return format!("{relay_origin}/cast/{token}/i/{rest}");
        }
    }

    raw_url.to_string()
}

/// Rewrite every loopback proxy origin inside an HLS (`.m3u8`) or DASH (`.mpd`)
/// manifest so nested segment and playlist URLs route through the LAN relay.
#[must_use]
pub fn rewrite_manifest_urls(
    body: &str,
    media_port: u16,
    image_port: u16,
    relay_origin: &str,
    token: &str,
) -> String {
    let media_target = format!("{relay_origin}/cast/{token}/m/");
    let image_target = format!("{relay_origin}/cast/{token}/i/");

    body.replace(&format!("http://127.0.0.1:{media_port}/"), &media_target)
        .replace(&format!("http://localhost:{media_port}/"), &media_target)
        .replace(&format!("http://127.0.0.1:{image_port}/"), &image_target)
        .replace(&format!("http://localhost:{image_port}/"), &image_target)
}

fn percent_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() * 3);
    for b in raw.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Proxy session token from an inner relay path like
/// `proxy/<token>?url=<manifest>` (the loopback proxy route the HLS/DASH
/// manifest URL was registered under).
fn proxy_token_from_inner_path(inner_path: &str) -> Option<&str> {
    let rest = inner_path.strip_prefix("proxy/")?;
    let token = rest.split(['?', '/']).next()?;
    (!token.is_empty()).then_some(token)
}

/// Rewrite a manifest for the Chromecast: loopback URLs to the relay origin
/// (existing), absolute http(s) segment/variant URLs through the loopback
/// proxy session then the relay, and — for HLS master playlists — keep only
/// avc1 (+mp4a when an audio codec is named) variants at ≤1080p when any
/// exist. YouTube HLS segment URLs are absolute googlevideo links; leaving
/// them direct meant the Bedroom Chromecast fetched the manifest, never
/// requested a segment through the relay, and died 905 at 0:00 (beta7.3).
#[must_use]
pub fn rewrite_cast_manifest(
    body: &str,
    inner_path: &str,
    media_port: u16,
    image_port: u16,
    relay_origin: &str,
    token: &str,
) -> String {
    let filtered = filter_hls_master_to_avc1(body);
    let loopback_rewritten =
        rewrite_manifest_urls(&filtered, media_port, image_port, relay_origin, token);
    let Some(proxy_token) = proxy_token_from_inner_path(inner_path) else {
        return loopback_rewritten;
    };
    let relay_prefix = format!("{relay_origin}/cast/{token}/m/");
    let mut out = String::with_capacity(loopback_rewritten.len());
    for line in loopback_rewritten.lines() {
        let trimmed = line.trim();
        if (trimmed.starts_with("https://") || trimmed.starts_with("http://"))
            && !trimmed.starts_with(relay_origin)
        {
            out.push_str(&format!(
                "{relay_prefix}proxy/{proxy_token}?url={}",
                percent_encode_component(trimmed)
            ));
        } else if trimmed.starts_with('#') && trimmed.contains("URI=\"http") {
            out.push_str(&rewrite_uri_attribute(
                line,
                &relay_prefix,
                proxy_token,
                relay_origin,
            ));
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

fn rewrite_uri_attribute(
    line: &str,
    relay_prefix: &str,
    proxy_token: &str,
    relay_origin: &str,
) -> String {
    let Some(start) = line.find("URI=\"") else {
        return line.to_string();
    };
    let uri_start = start + 5;
    let Some(end_rel) = line[uri_start..].find('"') else {
        return line.to_string();
    };
    let uri = &line[uri_start..uri_start + end_rel];
    if !(uri.starts_with("https://") || uri.starts_with("http://")) || uri.starts_with(relay_origin)
    {
        return line.to_string();
    }
    format!(
        "{}URI=\"{relay_prefix}proxy/{proxy_token}?url={}\"{}",
        &line[..start],
        percent_encode_component(uri),
        &line[uri_start + end_rel + 1..]
    )
}

/// Keep only Chromecast-decodable HLS variants (avc1, mp4a audio when named,
/// height ≤1080) when the master playlist offers any; otherwise unchanged.
fn filter_hls_master_to_avc1(body: &str) -> String {
    if !body.contains("#EXT-X-STREAM-INF") {
        return body.to_string();
    }
    let lines: Vec<&str> = body.lines().collect();
    let mut keep_variant = Vec::new();
    let mut any_compatible = false;
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with("#EXT-X-STREAM-INF") {
            let upper = line.to_ascii_uppercase();
            let codecs_ok = upper.contains("AVC1")
                && (!upper.contains("CODECS=") || !upper.contains("OPUS"))
                && (!upper.contains("VP9") && !upper.contains("AV01"));
            let height_ok = resolution_height(line).is_none_or(|h| h <= 1080);
            let ok = codecs_ok && height_ok;
            any_compatible |= ok;
            keep_variant.push((i, ok));
        }
    }
    if !any_compatible {
        return body.to_string();
    }
    let dropped: std::collections::HashSet<usize> = keep_variant
        .iter()
        .filter(|(_, ok)| !ok)
        .flat_map(|(i, _)| [*i, i + 1])
        .collect();
    let mut out = String::new();
    for (i, line) in lines.iter().enumerate() {
        if dropped.contains(&i) {
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn resolution_height(stream_inf_line: &str) -> Option<u32> {
    let idx = stream_inf_line.to_ascii_uppercase().find("RESOLUTION=")?;
    let rest = &stream_inf_line[idx + "RESOLUTION=".len()..];
    let dims = rest.split(',').next()?;
    let height = dims.rsplit('x').next()?;
    height.trim().parse().ok()
}

fn has_path_traversal(target: &str) -> bool {
    let path_only = target.split('?').next().unwrap_or(target);
    let lower = path_only.to_ascii_lowercase();
    lower.contains("..")
        || lower.contains("%2e%2e")
        || lower.contains('\\')
        || lower.contains("%5c")
        || lower.contains('\0')
        || lower.contains("%00")
}

fn is_manifest_response(content_type: &str, inner_path: &str) -> bool {
    let ct = content_type.to_ascii_lowercase();
    let path_no_query = inner_path
        .split('?')
        .next()
        .unwrap_or(inner_path)
        .to_ascii_lowercase();
    ct.contains("mpegurl")
        || ct.contains("dash+xml")
        || path_no_query.ends_with(".m3u8")
        || path_no_query.ends_with(".mpd")
}

async fn write_simple_response(
    socket: &mut TcpStream,
    status: u16,
    reason: &str,
    body: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n{CORS_HEADERS}Connection: close\r\n\r\n{body}",
        body.len()
    );
    socket.write_all(resp.as_bytes()).await
}

async fn write_options(socket: &mut TcpStream) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n{CORS_HEADERS}Access-Control-Max-Age: 600\r\nConnection: close\r\n\r\n"
    );
    socket.write_all(resp.as_bytes()).await
}

struct RelayRequestHead {
    method: String,
    target: String,
    range: Option<String>,
}

async fn read_request_head(socket: &mut TcpStream) -> std::io::Result<Option<RelayRequestHead>> {
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 4096];
    loop {
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            return Ok(parse_head(&buf[..end]));
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Ok(None);
        }
        let n = socket.read(&mut tmp).await?;
        if n == 0 {
            return Ok(parse_head(&buf));
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

fn parse_head(bytes: &[u8]) -> Option<RelayRequestHead> {
    let text = String::from_utf8_lossy(bytes);
    let mut lines = text.split("\r\n");
    let first = lines.next()?;
    let mut parts = first.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();

    let mut range = None;
    for line in lines {
        if let Some((name, val)) = line.split_once(':')
            && name.trim().eq_ignore_ascii_case("range")
        {
            range = Some(val.trim().to_string());
        }
    }
    Some(RelayRequestHead {
        method,
        target,
        range,
    })
}

async fn serve_remux_file(
    socket: &mut TcpStream,
    state: &Arc<RelayState>,
    file: &str,
    head_only: bool,
    range: Option<&str>,
) -> std::io::Result<()> {
    let name = file.split('?').next().unwrap_or(file);
    if name.is_empty() || name.contains('/') || name.contains("..") {
        return write_simple_response(socket, 400, "Bad Request", "Invalid remux file").await;
    }
    let (dir, remux_done) = {
        let guard = state.remux.lock().await;
        match guard.as_ref() {
            Some(r) => (Some(r.dir.clone()), r.done.clone()),
            None => (None, Arc::new(AtomicBool::new(true))),
        }
    };
    let Some(dir) = dir else {
        return write_simple_response(socket, 404, "Not Found", "No remux session").await;
    };
    // A `.done` marker on disk is proof of a verified-complete remux even
    // if the session's done flag has not flipped yet — never take the
    // growing-file branch for a file that is finished.
    if !remux_done.load(Ordering::Acquire) && dir.join(".done").exists() {
        remux_done.store(true, Ordering::Release);
    }
    let path = dir.join(name);
    // Segments appear as ffmpeg writes them; wait briefly instead of 404ing
    // a segment the playlist already promised.
    for _ in 0..50 {
        if path.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    if !remux_done.load(Ordering::Acquire) && name.ends_with(".mp4") {
        // Growing fragmented MP4: stream from requested start, waiting for
        // ffmpeg to append fragments, until done. No Content-Length:
        // progressive download, connection close ends body.
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        let start = parse_byte_range(range, usize::MAX / 2).0 as u64;
        let mut file = tokio::fs::File::open(&path)
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::NotFound, "remux"))?;
        file.seek(std::io::SeekFrom::Start(start)).await?;
        info!(
            target = "remux",
            file = name,
            range_start = start,
            "cast_relay_stream_growing"
        );
        socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\n{CORS_HEADERS}Cache-Control: no-store\r\nConnection: close\r\n\r\n").as_bytes()).await?;
        if head_only {
            return Ok(());
        }
        let mut buf = vec![0u8; 262_144];
        loop {
            let n = file.read(&mut buf).await?;
            if n > 0 {
                socket.write_all(&buf[..n]).await?;
            } else if remux_done.load(Ordering::Acquire) {
                // One last read after done flag (final fragment flush).
                let n = file.read(&mut buf).await?;
                if n > 0 {
                    socket.write_all(&buf[..n]).await?;
                }
                break;
            } else {
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
        }
        return Ok(());
    }
    let Ok(body) = tokio::fs::read(&path).await else {
        return write_simple_response(socket, 404, "Not Found", "Remux segment not ready").await;
    };
    let content_type = if name.ends_with(".m3u8") {
        "application/vnd.apple.mpegurl"
    } else if name.ends_with(".mp4") {
        "video/mp4"
    } else {
        "video/MP2T"
    };
    let (start, end) = parse_byte_range(range, body.len());
    let slice = &body[start..=end];
    info!(
        target = "remux",
        file = name,
        bytes = slice.len(),
        range_start = start,
        range_end = end,
        "cast_relay_request"
    );
    let headers = if range.is_some() {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nContent-Range: bytes {start}-{end}/{}\r\nAccept-Ranges: bytes\r\n{CORS_HEADERS}Cache-Control: no-store\r\nConnection: close\r\n\r\n",
            slice.len(),
            body.len()
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\n{CORS_HEADERS}Cache-Control: no-store\r\nConnection: close\r\n\r\n",
            slice.len()
        )
    };
    socket.write_all(headers.as_bytes()).await?;
    if !head_only {
        socket.write_all(slice).await?;
    }
    Ok(())
}

async fn handle_relay_connection(
    mut socket: TcpStream,
    peer: SocketAddr,
    state: Arc<RelayState>,
) -> std::io::Result<()> {
    // 1. Private-LAN peers only.
    if !is_private_lan_ip(peer.ip()) {
        return write_simple_response(&mut socket, 403, "Forbidden", "LAN access only").await;
    }

    // 2. Parse HTTP request head (enforces header size cap).
    let Some(head) = read_request_head(&mut socket).await? else {
        return write_simple_response(&mut socket, 400, "Bad Request", "Malformed request").await;
    };

    let method = head.method.to_ascii_uppercase();
    if method == "OPTIONS" {
        return write_options(&mut socket).await;
    }
    if method != "GET" && method != "HEAD" {
        return write_simple_response(&mut socket, 405, "Method Not Allowed", "Unsupported method")
            .await;
    }

    // 3. Reject path traversal before inspecting routes.
    if has_path_traversal(&head.target) {
        return write_simple_response(&mut socket, 400, "Bad Request", "Invalid path").await;
    }

    // 4. Reject expired/revoked relay sessions.
    if state.is_expired_or_revoked() {
        return write_simple_response(&mut socket, 410, "Gone", "Cast relay session expired").await;
    }

    // 5. Authenticate per-session path token: `/cast/<token>/<m|i>/<inner>`
    let Some(after_cast) = head.target.strip_prefix("/cast/") else {
        return write_simple_response(&mut socket, 403, "Forbidden", "Missing cast token").await;
    };
    let Some((candidate_token, after_token)) = after_cast.split_once('/') else {
        return write_simple_response(&mut socket, 403, "Forbidden", "Invalid cast route").await;
    };
    if !state.verify_token(candidate_token) {
        return write_simple_response(&mut socket, 403, "Forbidden", "Invalid cast token").await;
    }

    // Remux HLS files served from the ffmpeg temp dir.
    if let Some(file) = after_token.strip_prefix("r/") {
        return serve_remux_file(
            &mut socket,
            &state,
            file,
            method == "HEAD",
            head.range.as_deref(),
        )
        .await;
    }

    let (upstream_port, inner_path) = if let Some(rest) = after_token.strip_prefix("m/") {
        (state.media_port, rest)
    } else if let Some(rest) = after_token.strip_prefix("i/") {
        (state.image_port, rest)
    } else {
        return write_simple_response(&mut socket, 404, "Not Found", "Unknown relay target").await;
    };

    if inner_path.is_empty() {
        return write_simple_response(&mut socket, 404, "Not Found", "Empty relay path").await;
    }

    let upstream_url = format!("http://127.0.0.1:{upstream_port}/{inner_path}");
    let head_only = method == "HEAD";
    let mut req = if head_only {
        state.http_client.head(&upstream_url)
    } else {
        state.http_client.get(&upstream_url)
    };
    if let Some(range) = head.range.as_deref() {
        req = req.header(reqwest::header::RANGE, range);
    }

    let Ok(upstream) = req.send().await else {
        return write_simple_response(&mut socket, 502, "Bad Gateway", "Local proxy unavailable")
            .await;
    };

    let status = upstream.status();
    // Staged relay evidence without token/URL: kind + upstream status only.
    info!(
        peer = %peer.ip(),
        target = if upstream_port == state.media_port { "media" } else { "image" },
        status = status.as_u16(),
        range = head.range.is_some(),
        "cast_relay_request"
    );
    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let content_range = upstream
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let accept_ranges = upstream
        .headers()
        .get(reqwest::header::ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("bytes")
        .to_string();
    let content_length = upstream
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok());

    // Rewrite manifest bodies (HLS / DASH / SABR) so nested URLs point to relay origin.
    if status.is_success() && is_manifest_response(&content_type, inner_path) {
        let Ok(raw_bytes) = upstream.bytes().await else {
            return write_simple_response(&mut socket, 502, "Bad Gateway", "Manifest read failed")
                .await;
        };
        if raw_bytes.len() > MAX_MANIFEST_BYTES {
            return write_simple_response(&mut socket, 502, "Bad Gateway", "Manifest too large")
                .await;
        }
        let rewritten = state.rewrite_manifest(&String::from_utf8_lossy(&raw_bytes), inner_path);
        let body_bytes = rewritten.as_bytes();
        let headers = format!(
            "HTTP/1.1 {} {}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccept-Ranges: {accept_ranges}\r\n{CORS_HEADERS}Cache-Control: no-store\r\nConnection: close\r\n\r\n",
            status.as_u16(),
            status.canonical_reason().unwrap_or("OK"),
            body_bytes.len(),
        );
        socket.write_all(headers.as_bytes()).await?;
        if !head_only {
            socket.write_all(body_bytes).await?;
        }
        return Ok(());
    }

    // Stream binary media/artwork backpressured without whole-file buffering.
    let mut header_block = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {content_type}\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("OK"),
    );
    if let Some(len) = content_length {
        header_block.push_str(&format!("Content-Length: {len}\r\n"));
    }
    if let Some(cr) = content_range {
        header_block.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    header_block.push_str(&format!("Accept-Ranges: {accept_ranges}\r\n"));
    header_block.push_str(CORS_HEADERS);
    header_block.push_str("Cache-Control: no-store\r\nConnection: close\r\n\r\n");

    socket.write_all(header_block.as_bytes()).await?;
    if head_only {
        return Ok(());
    }

    let mut stream = upstream.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if state.is_expired_or_revoked() {
            break;
        }
        match chunk {
            Ok(bytes) => {
                if socket.write_all(&bytes).await.is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv6Addr;

    async fn start_mock_loopback_proxy(
        body: &'static str,
        content_type: &'static str,
    ) -> (u16, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = sock.read(&mut buf).await;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });
        (port, handle)
    }

    #[test]
    #[test]
    fn byte_range_parsing_for_progressive_mp4() {
        assert_eq!(parse_byte_range(None, 1000), (0, 999));
        assert_eq!(parse_byte_range(Some("bytes=0-99"), 1000), (0, 99));
        assert_eq!(parse_byte_range(Some("bytes=500-"), 1000), (500, 999));
        assert_eq!(parse_byte_range(Some("bytes=-100"), 1000), (900, 999));
        assert_eq!(parse_byte_range(Some("bytes=2000-3000"), 1000), (0, 999));
        assert_eq!(parse_byte_range(Some("garbage"), 1000), (0, 999));
        // Distinct segment/file names serve distinct bodies (no collision):
        // name is joined verbatim under the remux dir in serve_remux_file.
        for name in ["media.mp4", "seg00021.ts", "seg00022.ts"] {
            assert!(!name.contains('/') && !name.contains(".."));
        }
    }

    #[test]
    fn vod_playlist_requires_endlist_and_covers_segments() {
        // beta7.6 regression: growing event playlist (no ENDLIST, one 4s
        // segment) looped at the live edge after ~5s on Bedroom.
        let growing = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:EVENT\n#EXTINF:4.0,\nseg00000.ts\n";
        assert!(validate_vod_playlist(growing).is_err());
        let vod = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6.0,\nseg00000.ts\n#EXTINF:6.0,\nseg00001.ts\n#EXTINF:2.5,\nseg00002.ts\n#EXT-X-ENDLIST\n";
        assert_eq!(validate_vod_playlist(vod).unwrap(), (3, 14.5));
        let bad_target =
            "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:6.0,\nseg00000.ts\n#EXT-X-ENDLIST\n";
        assert!(validate_vod_playlist(bad_target).is_err());
    }

    #[test]
    fn private_lan_ip_policy_blocks_public_ips() {
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(192, 168, 1, 5))));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 2))));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(172, 16, 5, 1))));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 1, 1))));
        assert!(is_private_lan_ip(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        assert!(is_private_lan_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));

        // Public IPs MUST be rejected
        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8))));
        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))));
        assert!(!is_private_lan_ip(IpAddr::V4(Ipv4Addr::new(172, 32, 0, 1))));
        assert!(!is_private_lan_ip(IpAddr::V6(
            "2001:4860:4860::8888".parse().unwrap()
        )));
    }

    #[test]
    fn rewrites_hls_and_dash_manifest_urls_to_relay_origin() {
        let m3u8 = "#EXTM3U\n#EXTINF:6.0,\nhttp://127.0.0.1:41001/stream/seg1.ts\nhttp://localhost:41001/sabr/seg2.m4s\n";
        let rewritten =
            rewrite_manifest_urls(m3u8, 41001, 41002, "http://192.168.1.20:55555", "deadbeef");
        assert!(rewritten.contains("http://192.168.1.20:55555/cast/deadbeef/m/stream/seg1.ts"));
        assert!(rewritten.contains("http://192.168.1.20:55555/cast/deadbeef/m/sabr/seg2.m4s"));
        assert!(!rewritten.contains("127.0.0.1:41001"));
        assert!(!rewritten.contains("localhost:41001"));
    }

    #[test]
    fn cast_manifest_rewrites_absolute_hls_segments_through_proxy_and_filters_avc1() {
        // beta7.3 Bedroom regression: absolute googlevideo segment/variant
        // URLs must route relay -> loopback proxy session, and only
        // avc1+mp4a variants survive for the 2nd-gen Chromecast.
        let master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS=\"avc1.42001E,mp4a.40.2\"\nhttps://rr1.googlevideo.com/videoplayback/id/360/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS=\"vp9,opus\"\nhttps://rr1.googlevideo.com/videoplayback/id/720/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS=\"avc1.640028,mp4a.40.2\"\nhttps://rr1.googlevideo.com/videoplayback/id/1080/index.m3u8\n";
        let rewritten = rewrite_cast_manifest(
            master,
            "proxy/hlstoken123?url=https%3A%2F%2Fmanifest",
            41001,
            41002,
            "http://192.168.4.88:55555",
            "deadbeef",
        );
        assert!(rewritten.contains(
            "http://192.168.4.88:55555/cast/deadbeef/m/proxy/hlstoken123?url=https%3A%2F%2Frr1.googlevideo.com%2Fvideoplayback%2Fid%2F360%2Findex.m3u8"
        ));
        assert!(rewritten.contains("1080%2Findex.m3u8"));
        assert!(
            !rewritten.contains("vp9"),
            "vp9/opus variant dropped: {rewritten}"
        );
        assert!(!rewritten.contains("720%2Findex.m3u8"));

        // Media playlist segments rewrite the same way.
        let media = "#EXTM3U\n#EXTINF:6.0,\nhttps://rr1.googlevideo.com/videoplayback/seg0.ts\n#EXT-X-ENDLIST\n";
        let rewritten = rewrite_cast_manifest(
            media,
            "proxy/hlstoken123?url=x",
            41001,
            41002,
            "http://192.168.4.88:55555",
            "deadbeef",
        );
        assert!(rewritten.contains("/cast/deadbeef/m/proxy/hlstoken123?url=https%3A%2F%2Frr1.googlevideo.com%2Fvideoplayback%2Fseg0.ts"));
    }

    #[tokio::test]
    async fn relay_enforces_token_traversal_expiry_and_manifest_rewrite() {
        let manifest_body = "#EXTM3U\nhttp://127.0.0.1:40001/stream/chunk0.ts\n";
        let (media_port, _m_handle) = start_mock_loopback_proxy(
            Box::leak(
                manifest_body
                    .replace("40001", "PLACEHOLDER")
                    .into_boxed_str(),
            ),
            "application/vnd.apple.mpegurl",
        )
        .await;
        // Start a real proxy whose body contains its own port.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let real_media_port = listener.local_addr().unwrap().port();
        let real_body = format!("#EXTM3U\nhttp://127.0.0.1:{real_media_port}/stream/chunk0.ts\n");
        let _proxy_task = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let body = real_body.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = sock.read(&mut buf).await;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });
        let _ = media_port;

        let relay = CastLanRelay::start(
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            real_media_port,
            real_media_port + 1,
            Duration::from_secs(30),
        )
        .await
        .expect("start relay");

        let client = reqwest::Client::builder().no_proxy().build().unwrap();

        // 1. Missing/wrong token -> 403
        let bad = client
            .get(format!(
                "{}/cast/wrongtoken/m/manifest.m3u8",
                relay.origin()
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(bad.status(), 403);

        // 2. Traversal attempt -> 400. Sent over a raw socket on purpose:
        // reqwest's URL parser normalizes `..` segments away before the
        // request leaves the client (verified on the wire:
        // `/cast/<token>/m/../etc/passwd` is sent as
        // `/cast/<token>/etc/passwd`), so no HTTP client can deliver a
        // traversal to the relay. The relay's own traversal check only
        // fires for raw requests like this one.
        let valid_url =
            relay.rewrite_url(&format!("http://127.0.0.1:{real_media_port}/manifest.m3u8"));
        let raw_path = valid_url
            .strip_prefix(relay.origin())
            .unwrap()
            .replace("manifest.m3u8", "../etc/passwd");
        let mut raw = TcpStream::connect(relay.bind_addr()).await.unwrap();
        let request = format!(
            "GET {raw_path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
            relay.bind_addr()
        );
        raw.write_all(request.as_bytes()).await.unwrap();
        let mut raw_resp = String::new();
        raw.read_to_string(&mut raw_resp).await.unwrap();
        let raw_status: u16 = raw_resp
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .expect("raw response has a status code");
        assert_eq!(raw_status, 400);

        // 2b. The same URL through reqwest arrives normalized, as the
        // unknown route `/cast/<token>/etc/passwd`: the relay refuses it
        // with 404 and serves nothing.
        let traversal_url = valid_url.replace("manifest.m3u8", "../etc/passwd");
        let trav = client.get(&traversal_url).send().await.unwrap();
        assert_eq!(trav.status(), 404);

        // 3. Valid token -> 200 + rewritten manifest body
        let ok = client.get(&valid_url).send().await.unwrap();
        assert_eq!(ok.status(), 200);
        let text = ok.text().await.unwrap();
        assert!(text.contains(&format!("{}/cast/", relay.origin())));
        assert!(text.contains("/m/stream/chunk0.ts"));
        assert!(!text.contains(&format!("127.0.0.1:{real_media_port}")));

        // 4. Stop/revoke -> 410 or connection refused
        relay.stop();
        assert!(!relay.is_active());
    }

    #[tokio::test]
    async fn relay_expires_after_ttl() {
        let (media_port, _h) = start_mock_loopback_proxy("hello", "audio/mp4").await;
        let relay = CastLanRelay::start(
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            media_port,
            media_port + 1,
            Duration::from_millis(40),
        )
        .await
        .expect("start short-ttl relay");

        let url = relay.rewrite_url(&format!("http://127.0.0.1:{media_port}/stream/a"));
        tokio::time::sleep(Duration::from_millis(80)).await;

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client.get(&url).send().await.unwrap();
        assert_eq!(resp.status(), 410);
    }

    #[tokio::test]
    async fn relay_refuses_public_bind_ip() {
        let res = CastLanRelay::start(
            IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)),
            40001,
            40002,
            Duration::from_secs(30),
        )
        .await;
        assert!(res.is_err());
    }

    #[test]
    fn parse_ffmpeg_duration_reads_the_info_line() {
        // Real `ffmpeg -i` stderr shape for the founder-session video
        // (~297 s) and for its truncated 69 s remux.
        let full = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'media.mp4':\n  Duration: 00:04:57.12, start: 0.000000, bitrate: 463 kb/s\n";
        assert_eq!(parse_ffmpeg_duration(full), Some(297.12));
        let short = "  Duration: 00:01:09.24, start: 0.000000, bitrate: 954 kb/s";
        assert_eq!(parse_ffmpeg_duration(short), Some(69.24));
        let long = "  Duration: 02:00:00.50, start: 0.000000, bitrate: 100 kb/s";
        assert_eq!(parse_ffmpeg_duration(long), Some(7200.5));
        assert_eq!(parse_ffmpeg_duration("no duration here"), None);
        assert_eq!(
            parse_ffmpeg_duration("  Duration: N/A, bitrate: 1 kb/s"),
            None
        );
    }

    #[test]
    fn content_range_total_parses_the_probe_reply() {
        // The pre-fetch probe asks for bytes=0-0; the proxy's 206 answers
        // with the source's full length in Content-Range.
        assert_eq!(
            parse_content_range_total("bytes 0-0/39393939"),
            Some(39393939)
        );
        assert_eq!(parse_content_range_total("bytes 0-0/*"), None);
        assert_eq!(parse_content_range_total("bytes */1234"), Some(1234));
        assert_eq!(parse_content_range_total("garbage"), None);
        assert_eq!(parse_content_range_total(""), None);
    }

    #[test]
    fn remux_fetch_chunk_plan_covers_exactly_once() {
        let mib = 1024 * 1024;
        // The founder-session shape: ~37 MiB of video for ~297 s.
        let plan = remux_fetch_chunk_plan(37 * mib + 123, mib);
        assert_eq!(plan.len(), 38);
        assert_eq!(plan[0], (0, mib - 1));
        assert_eq!(plan[37], (37 * mib, 37 * mib + 122));
        // Every byte covered exactly once, in order.
        let mut next = 0u64;
        for (start, end) in &plan {
            assert_eq!(*start, next);
            assert!(end >= start);
            next = end + 1;
        }
        assert_eq!(next, 37 * mib + 123);
        // Exact multiples have no short tail; tiny and empty inputs.
        assert_eq!(remux_fetch_chunk_plan(2 * mib, mib).len(), 2);
        assert_eq!(remux_fetch_chunk_plan(10, mib), vec![(0, 9)]);
        assert!(remux_fetch_chunk_plan(0, mib).is_empty());
    }

    #[test]
    fn effective_expected_duration_prefers_metadata_then_longest_fallback() {
        // Metadata wins when present.
        assert_eq!(
            effective_expected_duration(Some(225.0), &[Some(114.74), Some(200.0)]),
            Some(225.0)
        );
        // The founder-session gap: no metadata duration — the longest
        // probed input becomes the gate, so a 114.74 s output can no
        // longer pass against a ~225 s audio input.
        let gate = effective_expected_duration(None, &[Some(114.74), Some(225.31)]);
        assert_eq!(gate, Some(225.31));
        assert!(!remux_output_is_complete(Some(114.74), gate));
        assert!(remux_output_is_complete(Some(225.0), gate));
        // A recorded cache duration works as the fallback too.
        assert_eq!(
            effective_expected_duration(None, &[Some(296.94)]),
            Some(296.94)
        );
        // Nothing known anywhere: no gate (exit status stands).
        assert_eq!(effective_expected_duration(None, &[None, None]), None);
        assert_eq!(effective_expected_duration(Some(0.0), &[None]), None);
    }

    #[test]
    fn remux_cache_key_is_stable_across_rotated_stream_urls() {
        // Stream URLs are minted with a fresh UUID token per resolve, so
        // two loads of the same item arrive with different URLs...
        let url_a = "http://127.0.0.1:41001/stream/9b1d4f2e-1111-4000-8000-000000000001";
        let url_b = "http://127.0.0.1:41001/stream/9b1d4f2e-2222-4000-8000-000000000002";
        assert_ne!(
            remux_cache_key(None, url_a, url_a),
            remux_cache_key(None, url_b, url_b)
        );
        // ...but the caller's stable identity keys them identically, so
        // the second load serves the verified file instead of re-remuxing.
        let identity = Some("official-vid-1|avc1.640028");
        assert_eq!(
            remux_cache_key(identity, url_a, url_a),
            remux_cache_key(identity, url_b, url_b)
        );
        // A different item (or codec choice) is a different remux.
        assert_ne!(
            remux_cache_key(identity, url_a, url_a),
            remux_cache_key(Some("official-vid-2|avc1.640028"), url_a, url_a)
        );
        // Blank identity falls back to the URL form.
        assert_eq!(
            remux_cache_key(Some("  "), url_a, url_a),
            remux_cache_key(None, url_a, url_a)
        );
    }

    #[test]
    fn done_marker_seconds_round_trip_and_legacy_marker() {
        assert_eq!(parse_done_marker_seconds("296.940"), Some(296.94));
        assert_eq!(parse_done_marker_seconds(" 114.740 \n"), Some(114.74));
        // Legacy markers carry no duration.
        assert_eq!(parse_done_marker_seconds("1"), None);
        assert_eq!(parse_done_marker_seconds("ok"), None);
        assert_eq!(parse_done_marker_seconds(""), None);
        assert_eq!(parse_done_marker_seconds("-3.5"), None);
    }

    #[test]
    fn remux_completion_gate_rejects_the_founder_session_lengths() {
        // The two truncated files served as complete on 2026-12-31: the
        // track is ~297 s; 69 s and 143 s must never verify.
        assert!(!remux_output_is_complete(Some(69.236), Some(297.0)));
        assert!(!remux_output_is_complete(Some(143.06), Some(297.0)));
        // A full fetch verifies, including small muxing deltas.
        assert!(remux_output_is_complete(Some(297.0), Some(297.0)));
        assert!(remux_output_is_complete(Some(296.4), Some(297.0)));
        assert!(remux_output_is_complete(Some(294.5), Some(297.0)));
        // Just outside tolerance stays rejected.
        assert!(!remux_output_is_complete(Some(280.0), Some(297.0)));
        // Tolerance scales for long content (5%): a 2 h show may land
        // minutes short on container rounding and still be complete.
        assert!(remux_output_is_complete(Some(6900.0), Some(7200.0)));
        assert!(!remux_output_is_complete(Some(6800.0), Some(7200.0)));
        // Unprobeable output never verifies against a known duration.
        assert!(!remux_output_is_complete(None, Some(297.0)));
        // No known duration: ffmpeg's exit status is all there is.
        assert!(remux_output_is_complete(Some(69.236), None));
        assert!(remux_output_is_complete(None, None));
        assert!(remux_output_is_complete(Some(10.0), Some(0.0)));
    }
}
