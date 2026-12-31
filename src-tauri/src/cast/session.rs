//! CastV2 TLS sender session manager.
//!
//! Connects to a Chromecast over TLS (port 8009), launches App ID `E5A55C89`
//! ("Flow — Dollhouse Deviants Tuned") with NO silent fallback to `CC1AD845`,
//! manages the short-lived LAN media relay, and emits live `cast-status` events.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use rustls::DigitallySignedStruct;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncWrite, split};
use tokio::net::TcpStream;
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio_rustls::TlsConnector;
use tracing::{debug, info, warn};

use super::discovery::CastDevice;
use super::protocol::{
    CastCustomState, CastErrorPayload, CastMediaMetadata, CastMessage, CastStage, FLOW_CAST_APP_ID,
    NS_HEARTBEAT, NS_MEDIA, NS_RECEIVER, RECEIVER_ID, close_msg, connect_msg, flow_state_msg,
    launch_msg, load_media_msg, media_get_status_msg, media_pause_msg, media_play_msg,
    media_seek_msg, media_stop_msg, ping_msg, pong_msg, read_cast_message, set_volume_msg,
    stop_app_msg, write_cast_message,
};
use super::relay::{CastLanRelay, DEFAULT_RELAY_TTL, select_lan_bind_ip};

/// Build Cast TLS config with explicit ring provider. Both ring and aws-lc-rs
/// are in tree (reqwest), so ClientConfig::builder() panics: no process-default
/// CryptoProvider can be auto-determined. Explicit provider, no global install.
fn cast_tls_config() -> rustls::ClientConfig {
    rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .expect("ring provider supports safe default protocol versions")
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(CastDeviceCertVerifier))
        .with_no_client_auth()
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(10);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);

/// Cast devices serve self-signed device certificates on LAN port 8009.
/// This verifier is strictly scoped to the CastV2 TLS connector.
#[derive(Debug)]
struct CastDeviceCertVerifier;

impl ServerCertVerifier for CastDeviceCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        vec![
            rustls::SignatureScheme::RSA_PKCS1_SHA256,
            rustls::SignatureScheme::RSA_PKCS1_SHA384,
            rustls::SignatureScheme::RSA_PKCS1_SHA512,
            rustls::SignatureScheme::ECDSA_NISTP256_SHA256,
            rustls::SignatureScheme::ECDSA_NISTP384_SHA384,
            rustls::SignatureScheme::RSA_PSS_SHA256,
            rustls::SignatureScheme::RSA_PSS_SHA384,
            rustls::SignatureScheme::RSA_PSS_SHA512,
            rustls::SignatureScheme::ED25519,
        ]
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastSessionSnapshot {
    pub connected: bool,
    pub device: Option<CastDevice>,
    pub app_id: Option<String>,
    pub session_id: Option<String>,
    pub transport_id: Option<String>,
    pub media_session_id: Option<i64>,
    pub player_state: String,
    pub idle_reason: Option<String>,
    pub current_time: f64,
    pub duration: f64,
    pub volume: f64,
    pub muted: bool,
}

impl Default for CastSessionSnapshot {
    fn default() -> Self {
        Self {
            connected: false,
            device: None,
            app_id: None,
            session_id: None,
            transport_id: None,
            media_session_id: None,
            player_state: "IDLE".to_string(),
            idle_reason: None,
            current_time: 0.0,
            duration: 0.0,
            volume: 1.0,
            muted: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastLoadRequest {
    pub content_url: String,
    pub content_type: String,
    #[serde(default)]
    pub codec: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub remux_video_url: Option<String>,
    #[serde(default)]
    pub remux_audio_url: Option<String>,
    /// Stable per-item identity for the remux cache (queue item id +
    /// codec). The remux URLs themselves rotate a fresh UUID token on
    /// every resolve, so they cannot key the cache across loads.
    #[serde(default)]
    pub remux_cache_key: Option<String>,
    pub metadata: CastMediaMetadata,
    #[serde(default)]
    pub start_time_seconds: f64,
    #[serde(default = "default_autoplay")]
    pub autoplay: bool,
    #[serde(default)]
    pub custom_state: Option<CastCustomState>,
}

fn default_autoplay() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastStopResult {
    pub last_position_seconds: f64,
    pub was_playing: bool,
}

struct PendingWaiter {
    request_id: u64,
    tx: oneshot::Sender<Value>,
}

struct ActiveCastSession {
    tx: mpsc::UnboundedSender<CastMessage>,
    snapshot: Arc<Mutex<CastSessionSnapshot>>,
    pending: Arc<Mutex<Vec<PendingWaiter>>>,
    next_req_id: AtomicU64,
    relay: Option<CastLanRelay>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

impl ActiveCastSession {
    fn next_request_id(&self) -> u64 {
        self.next_req_id.fetch_add(1, Ordering::Relaxed)
    }

    async fn send_and_wait(
        &self,
        msg: CastMessage,
        request_id: u64,
        stage: CastStage,
    ) -> Result<Value, CastErrorPayload> {
        let (resp_tx, resp_rx) = oneshot::channel();
        {
            let mut waiters = self.pending.lock().await;
            waiters.push(PendingWaiter {
                request_id,
                tx: resp_tx,
            });
        }
        self.tx.send(msg).map_err(|_| {
            CastErrorPayload::new(
                stage,
                "Cast session connection closed before sending command",
            )
        })?;

        tokio::time::timeout(RESPONSE_TIMEOUT, resp_rx)
            .await
            .map_err(|_| {
                CastErrorPayload::new(
                    stage,
                    "Timed out waiting for response from Chromecast receiver",
                )
            })?
            .map_err(|_| {
                CastErrorPayload::new(stage, "Chromecast closed the connection before answering")
            })
    }

    fn send_fire_and_forget(
        &self,
        msg: CastMessage,
        stage: CastStage,
    ) -> Result<(), CastErrorPayload> {
        self.tx
            .send(msg)
            .map_err(|_| CastErrorPayload::new(stage, "Cast session is no longer connected"))
    }

    fn shutdown(&mut self) {
        if let Some(relay) = self.relay.take() {
            relay.stop();
        }
        for handle in self.tasks.drain(..) {
            handle.abort();
        }
    }
}

impl Drop for ActiveCastSession {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Thread-safe Cast session manager stored in Tauri app state.
#[derive(Clone, Default)]
pub struct CastSessionManager {
    active: Arc<Mutex<Option<ActiveCastSession>>>,
}

impl CastSessionManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Connect to `device` over CastV2 TLS (port 8009) and launch `FLOW_CAST_APP_ID`.
    pub async fn connect(
        &self,
        device: CastDevice,
        app_handle: Option<AppHandle>,
    ) -> Result<CastSessionSnapshot, CastErrorPayload> {
        // Tear down any previous session cleanly first.
        let _ = self.stop().await;

        let addr = format!("{}:{}", device.host, device.port);
        let tcp = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(&addr))
            .await
            .map_err(|_| {
                CastErrorPayload::new(
                    CastStage::Connect,
                    format!("Timed out connecting to {} ({addr})", device.name),
                )
            })?
            .map_err(|err| {
                CastErrorPayload::new(
                    CastStage::Connect,
                    format!("Could not reach {} ({addr}): {err}", device.name),
                )
            })?;

        let tls_config = cast_tls_config();
        let connector = TlsConnector::from(Arc::new(tls_config));
        let server_name = ServerName::try_from(device.host.clone())
            .or_else(|_| ServerName::try_from("chromecast.local".to_string()))
            .map_err(|err| {
                CastErrorPayload::new(CastStage::Connect, format!("Invalid Cast host name: {err}"))
            })?;

        let tls_stream = tokio::time::timeout(CONNECT_TIMEOUT, connector.connect(server_name, tcp))
            .await
            .map_err(|_| {
                CastErrorPayload::new(
                    CastStage::Connect,
                    format!("TLS handshake timed out with {}", device.name),
                )
            })?
            .map_err(|err| {
                CastErrorPayload::new(
                    CastStage::Connect,
                    format!("TLS handshake failed with {}: {err}", device.name),
                )
            })?;

        self.connect_over_stream(device, tls_stream, app_handle)
            .await
    }

    /// Perform the CastV2 handshake (`CONNECT` -> `LAUNCH E5A55C89` -> `CONNECT transportId`)
    /// over any `AsyncRead + AsyncWrite` stream. Used by both production TLS and mock-receiver tests.
    pub async fn connect_over_stream<S>(
        &self,
        device: CastDevice,
        stream: S,
        app_handle: Option<AppHandle>,
    ) -> Result<CastSessionSnapshot, CastErrorPayload>
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let (mut reader, mut writer) = split(stream);
        let (tx, mut rx) = mpsc::unbounded_channel::<CastMessage>();
        let snapshot = Arc::new(Mutex::new(CastSessionSnapshot {
            connected: false,
            device: Some(device.clone()),
            ..CastSessionSnapshot::default()
        }));
        let pending: Arc<Mutex<Vec<PendingWaiter>>> = Arc::new(Mutex::new(Vec::new()));

        // Writer task
        let writer_task = tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if write_cast_message(&mut writer, &msg).await.is_err() {
                    break;
                }
            }
        });

        // Reader task
        let reader_tx = tx.clone();
        let reader_snapshot = Arc::clone(&snapshot);
        let reader_pending = Arc::clone(&pending);
        let reader_app = app_handle.clone();
        let reader_task = tokio::spawn(async move {
            while let Ok(msg) = read_cast_message(&mut reader).await {
                if msg.namespace == NS_HEARTBEAT {
                    if let Some(val) = msg.json_payload()
                        && val.get("type").and_then(Value::as_str) == Some("PING")
                    {
                        let _ = reader_tx.send(pong_msg());
                    }
                    continue;
                }

                let Some(json) = msg.json_payload() else {
                    continue;
                };

                // Update live snapshot from RECEIVER_STATUS / MEDIA_STATUS
                let mut changed = false;
                if msg.namespace == NS_RECEIVER
                    && json.get("type").and_then(Value::as_str) == Some("RECEIVER_STATUS")
                {
                    let mut snap = reader_snapshot.lock().await;
                    apply_receiver_status(&mut snap, &json);
                    changed = true;
                } else if msg.namespace == NS_MEDIA
                    && json.get("type").and_then(Value::as_str) == Some("MEDIA_STATUS")
                {
                    let mut snap = reader_snapshot.lock().await;
                    apply_media_status(&mut snap, &json);
                    changed = true;
                }

                if changed && let Some(handle) = reader_app.as_ref() {
                    let current = reader_snapshot.lock().await.clone();
                    let _ = handle.emit("cast-status", current);
                }

                // Resolve any request waiter matching requestId
                if let Some(req_id) = json.get("requestId").and_then(Value::as_u64) {
                    let mut waiters = reader_pending.lock().await;
                    if let Some(idx) = waiters.iter().position(|w| w.request_id == req_id) {
                        let waiter = waiters.remove(idx);
                        let _ = waiter.tx.send(json);
                    }
                }
            }

            // Mark disconnected when stream ends
            let mut snap = reader_snapshot.lock().await;
            snap.connected = false;
            if let Some(handle) = reader_app.as_ref() {
                let _ = handle.emit("cast-status", snap.clone());
            }
        });

        // Heartbeat task
        let hb_tx = tx.clone();
        let heartbeat_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(HEARTBEAT_INTERVAL);
            interval.tick().await;
            loop {
                interval.tick().await;
                if hb_tx.send(ping_msg()).is_err() {
                    break;
                }
            }
        });

        let session = ActiveCastSession {
            tx,
            snapshot: Arc::clone(&snapshot),
            pending,
            next_req_id: AtomicU64::new(1),
            relay: None,
            tasks: vec![writer_task, reader_task, heartbeat_task],
        };

        // Step 1: CONNECT to receiver-0
        session.send_fire_and_forget(connect_msg(RECEIVER_ID), CastStage::Connect)?;

        // Step 2: LAUNCH custom DDT receiver App ID E5A55C89 (NO silent fallback!)
        let req_id = session.next_request_id();
        let response = session
            .send_and_wait(
                launch_msg(FLOW_CAST_APP_ID, req_id),
                req_id,
                CastStage::Connect,
            )
            .await?;

        if response.get("type").and_then(Value::as_str) == Some("LAUNCH_ERROR") {
            let reason = response
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or("UNKNOWN");
            return Err(CastErrorPayload::new(
                CastStage::Connect,
                format!(
                    "Receiver rejected app {FLOW_CAST_APP_ID} ({reason}). Ensure this Chromecast is registered Ready For Testing for Flow — Dollhouse Deviants Tuned."
                ),
            ));
        }

        let (session_id, transport_id) = extract_app_session(&response, FLOW_CAST_APP_ID)
            .ok_or_else(|| {
                CastErrorPayload::new(
                    CastStage::Connect,
                    format!(
                        "Receiver did not launch app {FLOW_CAST_APP_ID}. No silent fallback was attempted."
                    ),
                )
            })?;

        // Step 3: CONNECT to the launched app's transportId
        session.send_fire_and_forget(connect_msg(&transport_id), CastStage::Connect)?;

        {
            let mut snap = snapshot.lock().await;
            snap.connected = true;
            snap.app_id = Some(FLOW_CAST_APP_ID.to_string());
            snap.session_id = Some(session_id);
            snap.transport_id = Some(transport_id);
        }

        let final_snapshot = snapshot.lock().await.clone();
        if let Some(handle) = app_handle.as_ref() {
            let _ = handle.emit("cast-status", final_snapshot.clone());
        }

        let mut guard = self.active.lock().await;
        *guard = Some(session);
        debug!(device = %device.name, app_id = FLOW_CAST_APP_ID, "cast_session_connected");
        Ok(final_snapshot)
    }

    /// Load audio or video media on the active Cast session, starting the
    /// authenticated LAN relay if needed and rewriting loopback URLs.
    pub async fn load(
        &self,
        request: CastLoadRequest,
        media_port: u16,
        image_port: u16,
    ) -> Result<CastSessionSnapshot, CastErrorPayload> {
        let mut guard = self.active.lock().await;
        let session = guard.as_mut().ok_or_else(|| {
            CastErrorPayload::new(CastStage::Load, "No active Chromecast session")
        })?;

        let (transport_id, target_host) = {
            let snap = session.snapshot.lock().await;
            let tid = snap.transport_id.clone().ok_or_else(|| {
                CastErrorPayload::new(CastStage::Load, "Receiver app transport is not ready")
            })?;
            let host = snap.device.as_ref().map(|d| d.host.clone());
            (tid, host)
        };

        // Ensure short-lived LAN relay is running & active.
        let needs_relay = session.relay.as_ref().is_none_or(|r| !r.is_active());
        if needs_relay {
            let bind_ip = select_lan_bind_ip(target_host.as_deref()).ok_or_else(|| {
                CastErrorPayload::new(
                    CastStage::Load,
                    "Could not find a private LAN network interface for the Cast media relay",
                )
            })?;
            let relay = CastLanRelay::start(bind_ip, media_port, image_port, DEFAULT_RELAY_TTL)
                .await
                .map_err(|err| CastErrorPayload::new(CastStage::Load, err))?;
            session.relay = Some(relay);
        }

        let relay = session.relay.as_ref().expect("relay initialized above");
        // Remux path: avc1 video + Opus audio -> muxed AAC HLS via ffmpeg.
        // YouTube HLS stalls BUFFERING at 0:00 on 2nd-gen Chromecast even
        // with segments relayed (beta7.4 live failure).
        let relayed_content_url = if let (Some(v), Some(a)) = (
            request.remux_video_url.as_deref(),
            request.remux_audio_url.as_deref(),
        ) {
            relay
                .start_remux(
                    v,
                    a,
                    request.metadata.duration_seconds,
                    request.remux_cache_key.as_deref(),
                )
                .await
                .map_err(|err| CastErrorPayload::new(CastStage::Load, err))?
        } else {
            relay.rewrite_url(&request.content_url)
        };
        let relayed_artwork_url = request
            .metadata
            .artwork_url
            .as_deref()
            .map(|u| relay.rewrite_url(u));

        // Anti-generic: push title/artist/artwork state BEFORE LOAD so the
        // receiver stage is populated even if media load stalls/fails.
        if let Some(custom_state) = request.custom_state.as_ref() {
            let _ = session
                .send_fire_and_forget(flow_state_msg(&transport_id, custom_state), CastStage::Load);
        }
        info!(
            content_type = %request.content_type,
            codec = request.codec.as_deref().unwrap_or("unknown"),
            source_kind = request.source_kind.as_deref().unwrap_or("unknown"),
            media_kind = ?request.metadata.media_kind,
            title = %request.metadata.title,
            relay_port = relay.bind_addr().port(),
            relayed = relayed_content_url != request.content_url,
            "cast_load_sending"
        );
        let req_id = session.next_request_id();
        let load_msg = load_media_msg(
            &transport_id,
            &relayed_content_url,
            &request.content_type,
            &request.metadata,
            relayed_artwork_url.as_deref(),
            request.start_time_seconds,
            request.autoplay,
            req_id,
        );

        let response = session
            .send_and_wait(load_msg, req_id, CastStage::Load)
            .await?;
        let resp_type = response.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let first_status = response
            .get("status")
            .and_then(Value::as_array)
            .and_then(|a| a.first());
        info!(
            response_type = resp_type,
            player_state = first_status
                .and_then(|f| f.get("playerState"))
                .and_then(|v| v.as_str())
                .unwrap_or(""),
            idle_reason = first_status
                .and_then(|f| f.get("idleReason"))
                .and_then(|v| v.as_str())
                .unwrap_or(""),
            media_session_id = first_status
                .and_then(|f| f.get("mediaSessionId"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            "cast_load_response"
        );
        if resp_type == "LOAD_FAILED" || resp_type == "INVALID_REQUEST" {
            let reason = response
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or("Receiver could not load media stream");
            return Err(CastErrorPayload::new(
                CastStage::Load,
                format!("Chromecast failed to load media ({resp_type}: {reason})"),
            ));
        }

        // Send custom receiver UI state (queue, shuffle, repeat) if provided.
        if let Some(custom_state) = request.custom_state {
            let _ = session.send_fire_and_forget(
                flow_state_msg(&transport_id, &custom_state),
                CastStage::Load,
            );
        }

        let snap = session.snapshot.lock().await.clone();
        Ok(snap)
    }

    pub async fn play(&self) -> Result<(), CastErrorPayload> {
        let guard = self.active.lock().await;
        let session = guard.as_ref().ok_or_else(|| {
            CastErrorPayload::new(CastStage::Load, "No active Chromecast session")
        })?;
        let (tid, msid) = active_media_ids(session).await?;
        let req_id = session.next_request_id();
        session.send_fire_and_forget(media_play_msg(&tid, msid, req_id), CastStage::Load)
    }

    pub async fn pause(&self) -> Result<(), CastErrorPayload> {
        let guard = self.active.lock().await;
        let session = guard.as_ref().ok_or_else(|| {
            CastErrorPayload::new(CastStage::Load, "No active Chromecast session")
        })?;
        let (tid, msid) = active_media_ids(session).await?;
        let req_id = session.next_request_id();
        session.send_fire_and_forget(media_pause_msg(&tid, msid, req_id), CastStage::Load)
    }

    pub async fn seek(&self, position_seconds: f64) -> Result<(), CastErrorPayload> {
        let guard = self.active.lock().await;
        let session = guard.as_ref().ok_or_else(|| {
            CastErrorPayload::new(CastStage::Load, "No active Chromecast session")
        })?;
        let (tid, msid) = active_media_ids(session).await?;
        let req_id = session.next_request_id();
        session.send_fire_and_forget(
            media_seek_msg(&tid, msid, position_seconds, req_id),
            CastStage::Load,
        )
    }

    pub async fn set_volume(&self, level: f64, muted: bool) -> Result<(), CastErrorPayload> {
        let guard = self.active.lock().await;
        let session = guard.as_ref().ok_or_else(|| {
            CastErrorPayload::new(CastStage::Connect, "No active Chromecast session")
        })?;
        let req_id = session.next_request_id();
        session.send_fire_and_forget(set_volume_msg(level, muted, req_id), CastStage::Connect)
    }

    pub async fn sync_custom_state(&self, state: CastCustomState) -> Result<(), CastErrorPayload> {
        let guard = self.active.lock().await;
        let Some(session) = guard.as_ref() else {
            return Ok(());
        };
        let tid = {
            let snap = session.snapshot.lock().await;
            snap.transport_id.clone()
        };
        if let Some(transport_id) = tid {
            session.send_fire_and_forget(flow_state_msg(&transport_id, &state), CastStage::Load)?;
        }
        Ok(())
    }

    pub async fn refresh_media_status(&self) -> Result<CastSessionSnapshot, CastErrorPayload> {
        let guard = self.active.lock().await;
        let Some(session) = guard.as_ref() else {
            return Ok(CastSessionSnapshot::default());
        };
        let tid = session.snapshot.lock().await.transport_id.clone();
        if let Some(transport_id) = tid {
            let req_id = session.next_request_id();
            let _ = session
                .send_fire_and_forget(media_get_status_msg(&transport_id, req_id), CastStage::Load);
        }
        Ok(session.snapshot.lock().await.clone())
    }

    /// Stop casting, revoke & tear down the LAN relay, and return the last known
    /// playback position so the frontend can resume playback locally.
    pub async fn stop(&self) -> Result<CastStopResult, CastErrorPayload> {
        let mut guard = self.active.lock().await;
        let Some(mut session) = guard.take() else {
            return Ok(CastStopResult {
                last_position_seconds: 0.0,
                was_playing: false,
            });
        };

        let snap = session.snapshot.lock().await.clone();
        if let (Some(tid), Some(msid)) = (snap.transport_id.as_deref(), snap.media_session_id) {
            let req_id = session.next_request_id();
            let _ = session.tx.send(media_stop_msg(tid, msid, req_id));
            let _ = session.tx.send(close_msg(tid));
        }
        if let Some(sid) = snap.session_id.as_deref() {
            let req_id = session.next_request_id();
            let _ = session.tx.send(stop_app_msg(sid, req_id));
        }
        let _ = session.tx.send(close_msg(RECEIVER_ID));

        // Give the writer a brief beat to flush STOP/CLOSE before tearing down.
        tokio::time::sleep(Duration::from_millis(50)).await;
        session.shutdown();

        if snap.connected {
            warn!("cast_session_stopped_and_relay_revoked");
        }
        Ok(CastStopResult {
            last_position_seconds: snap.current_time,
            was_playing: snap.player_state == "PLAYING" || snap.player_state == "BUFFERING",
        })
    }

    pub async fn status(&self) -> CastSessionSnapshot {
        let guard = self.active.lock().await;
        match guard.as_ref() {
            Some(session) => session.snapshot.lock().await.clone(),
            None => CastSessionSnapshot::default(),
        }
    }
}

async fn active_media_ids(session: &ActiveCastSession) -> Result<(String, i64), CastErrorPayload> {
    let snap = session.snapshot.lock().await;
    let tid = snap.transport_id.clone().ok_or_else(|| {
        CastErrorPayload::new(CastStage::Load, "Receiver transport not connected")
    })?;
    let msid = snap
        .media_session_id
        .ok_or_else(|| CastErrorPayload::new(CastStage::Load, "No media loaded on Chromecast"))?;
    Ok((tid, msid))
}

fn extract_app_session(receiver_status: &Value, expected_app_id: &str) -> Option<(String, String)> {
    let apps = receiver_status
        .get("status")?
        .get("applications")?
        .as_array()?;
    for app in apps {
        if app.get("appId").and_then(Value::as_str) == Some(expected_app_id) {
            let session_id = app.get("sessionId").and_then(Value::as_str)?.to_string();
            let transport_id = app.get("transportId").and_then(Value::as_str)?.to_string();
            return Some((session_id, transport_id));
        }
    }
    None
}

fn apply_receiver_status(snap: &mut CastSessionSnapshot, json: &Value) {
    if let Some(vol) = json.get("status").and_then(|s| s.get("volume")) {
        if let Some(level) = vol.get("level").and_then(Value::as_f64) {
            snap.volume = level.clamp(0.0, 1.0);
        }
        if let Some(muted) = vol.get("muted").and_then(Value::as_bool) {
            snap.muted = muted;
        }
    }
}

fn apply_media_status(snap: &mut CastSessionSnapshot, json: &Value) {
    let Some(first) = json
        .get("status")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
    else {
        return;
    };
    if let Some(msid) = first.get("mediaSessionId").and_then(Value::as_i64) {
        snap.media_session_id = Some(msid);
    }
    if let Some(state) = first.get("playerState").and_then(Value::as_str) {
        snap.player_state = state.to_string();
    }
    snap.idle_reason = first
        .get("idleReason")
        .and_then(Value::as_str)
        .map(str::to_string);
    if let Some(time) = first.get("currentTime").and_then(Value::as_f64) {
        snap.current_time = time;
    }
    if let Some(dur) = first
        .get("media")
        .and_then(|m| m.get("duration"))
        .and_then(Value::as_f64)
    {
        snap.duration = dur;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cast::protocol::{CastMediaKind, NS_CONNECTION, NS_FLOW_CUSTOM};
    use serde_json::json;

    fn mock_device() -> CastDevice {
        CastDevice {
            id: "mock-cc-1".to_string(),
            name: "Living Room Chromecast".to_string(),
            model: "Chromecast".to_string(),
            host: "127.0.0.1".to_string(),
            port: 8009,
            supports_video: true,
            supports_audio: true,
        }
    }

    #[tokio::test]
    async fn full_cast_session_against_mock_receiver() {
        let (client_io, mut server_io) = tokio::io::duplex(64 * 1024);

        let received_log = Arc::new(Mutex::new(Vec::<CastMessage>::new()));
        let server_log = Arc::clone(&received_log);

        // In-process mock Chromecast receiver
        let mock_task = tokio::spawn(async move {
            while let Ok(msg) = read_cast_message(&mut server_io).await {
                server_log.lock().await.push(msg.clone());
                let Some(payload) = msg.json_payload() else {
                    continue;
                };
                let msg_type = payload.get("type").and_then(|v| v.as_str()).unwrap_or("");
                let req_id = payload
                    .get("requestId")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);

                match (msg.namespace.as_str(), msg_type) {
                    (NS_RECEIVER, "LAUNCH") => {
                        let app_id = payload["appId"].as_str().unwrap_or("");
                        let resp = CastMessage::utf8(
                            RECEIVER_ID,
                            "sender-0",
                            NS_RECEIVER,
                            json!({
                                "type": "RECEIVER_STATUS",
                                "requestId": req_id,
                                "status": {
                                    "volume": { "level": 0.75, "muted": false },
                                    "applications": [{
                                        "appId": app_id,
                                        "sessionId": "sess-ddt-1",
                                        "transportId": "web-ddt-1",
                                        "displayName": "Flow — Dollhouse Deviants Tuned"
                                    }]
                                }
                            })
                            .to_string(),
                        );
                        write_cast_message(&mut server_io, &resp).await.unwrap();
                    }
                    (NS_MEDIA, "LOAD") => {
                        let resp = CastMessage::utf8(
                            "web-ddt-1",
                            "sender-0",
                            NS_MEDIA,
                            json!({
                                "type": "MEDIA_STATUS",
                                "requestId": req_id,
                                "status": [{
                                    "mediaSessionId": 77,
                                    "playerState": "PLAYING",
                                    "currentTime": 15.5,
                                    "media": { "duration": 240.0 }
                                }]
                            })
                            .to_string(),
                        );
                        write_cast_message(&mut server_io, &resp).await.unwrap();
                    }
                    (NS_CONNECTION, "CLOSE") if msg.destination_id == RECEIVER_ID => break,
                    _ => {}
                }
            }
        });

        let mgr = CastSessionManager::new();
        let snap = mgr
            .connect_over_stream(mock_device(), client_io, None)
            .await
            .expect("connect to mock receiver");
        assert!(snap.connected);
        assert_eq!(snap.app_id.as_deref(), Some("E5A55C89"));
        assert_eq!(snap.transport_id.as_deref(), Some("web-ddt-1"));
        assert!((snap.volume - 0.75).abs() < 0.01);

        let loaded = mgr
            .load(
                CastLoadRequest {
                    content_url: "http://127.0.0.1:41234/stream/track1".to_string(),
                    content_type: "audio/mp4".to_string(),
                    codec: Some("mp4a".to_string()),
                    remux_video_url: None,
                    remux_audio_url: None,
                    remux_cache_key: None,
                    source_kind: Some("audio".to_string()),
                    metadata: CastMediaMetadata {
                        title: "Neon Velvet".to_string(),
                        artist: "Dollhouse Deviants".to_string(),
                        album: Some("Nocturne".to_string()),
                        artwork_url: Some("http://127.0.0.1:41235/image/art1".to_string()),
                        media_kind: CastMediaKind::Audio,
                        duration_seconds: Some(240.0),
                    },
                    start_time_seconds: 15.5,
                    autoplay: true,
                    custom_state: Some(CastCustomState {
                        shuffle: true,
                        repeat_mode: "one".to_string(),
                        media_kind: CastMediaKind::Audio,
                        queue_index: 0,
                        queue_total: 3,
                        queue_preview: vec![],
                    }),
                },
                41234,
                41235,
            )
            .await
            .expect("load media");
        assert_eq!(loaded.player_state, "PLAYING");
        assert_eq!(loaded.media_session_id, Some(77));

        mgr.pause().await.unwrap();
        mgr.seek(42.0).await.unwrap();
        mgr.set_volume(0.5, false).await.unwrap();

        let stop_res = mgr.stop().await.unwrap();
        assert!(stop_res.was_playing);
        assert!((stop_res.last_position_seconds - 15.5).abs() < 0.01);

        let _ = mock_task.await;

        let messages = received_log.lock().await;
        // Verify LAUNCH used E5A55C89
        assert!(messages.iter().any(|m| {
            m.namespace == NS_RECEIVER
                && m.json_payload()
                    .and_then(|v| v["appId"].as_str().map(str::to_string))
                    .as_deref()
                    == Some("E5A55C89")
        }));
        // Verify LOAD rewrote loopback URLs to /cast/<token>/m/... and /i/...
        let load_json = messages
            .iter()
            .find(|m| {
                m.namespace == NS_MEDIA
                    && m.json_payload()
                        .and_then(|v| v["type"].as_str().map(str::to_string))
                        .as_deref()
                        == Some("LOAD")
            })
            .and_then(CastMessage::json_payload)
            .expect("LOAD message recorded");
        let content_id = load_json["media"]["contentId"].as_str().unwrap();
        assert!(content_id.contains("/cast/"));
        assert!(content_id.contains("/m/stream/track1"));
        assert!(!content_id.contains("127.0.0.1:41234"));
        let art_url = load_json["media"]["metadata"]["images"][0]["url"]
            .as_str()
            .unwrap();
        assert!(art_url.contains("/cast/"));
        assert!(art_url.contains("/i/image/art1"));
        assert_eq!(load_json["media"]["metadata"]["title"], "Neon Velvet");
        assert_eq!(
            load_json["media"]["metadata"]["artist"],
            "Dollhouse Deviants"
        );
        assert_eq!(load_json["media"]["metadata"]["albumName"], "Nocturne");

        // Verify custom Flow state message was sent
        assert!(messages.iter().any(|m| m.namespace == NS_FLOW_CUSTOM));
    }

    #[tokio::test]
    async fn launch_error_surfaces_connect_stage_without_silent_fallback() {
        let (client_io, mut server_io) = tokio::io::duplex(16 * 1024);

        let _mock_task = tokio::spawn(async move {
            while let Ok(msg) = read_cast_message(&mut server_io).await {
                if let Some(payload) = msg.json_payload()
                    && msg.namespace == NS_RECEIVER
                    && payload["type"] == "LAUNCH"
                {
                    let req_id = payload["requestId"].as_u64().unwrap_or(0);
                    let resp = CastMessage::utf8(
                        RECEIVER_ID,
                        "sender-0",
                        NS_RECEIVER,
                        json!({
                            "type": "LAUNCH_ERROR",
                            "requestId": req_id,
                            "reason": "NOT_FOUND"
                        })
                        .to_string(),
                    );
                    let _ = write_cast_message(&mut server_io, &resp).await;
                    break;
                }
            }
        });

        let mgr = CastSessionManager::new();
        let err = mgr
            .connect_over_stream(mock_device(), client_io, None)
            .await
            .expect_err("must surface launch error without fallback");
        assert_eq!(err.stage, CastStage::Connect);
        assert!(err.message.contains("E5A55C89"));
        assert!(err.message.contains("NOT_FOUND"));
    }
}

#[cfg(test)]
mod cast_tls_tests {
    #[test]
    fn cast_tls_config_builds_without_process_default_provider() {
        let _cfg = super::cast_tls_config();
    }
}
