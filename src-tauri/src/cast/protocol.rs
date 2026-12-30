//! Hand-rolled CastV2 (`extensions.api.cast_channel.CastMessage`) protobuf codec
//! and typed JSON message builders for Google Cast sender sessions.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Custom Google Cast Web Receiver App ID for "Flow — Dollhouse Deviants Tuned".
/// Unpublished; registered devices in Ready For Testing mode load this app directly.
/// We intentionally do NOT silently fall back to CC1AD845 on failure.
pub const FLOW_CAST_APP_ID: &str = "E5A55C89";

pub const SENDER_ID: &str = "sender-0";
pub const RECEIVER_ID: &str = "receiver-0";

pub const NS_CONNECTION: &str = "urn:x-cast:com.google.cast.tp.connection";
pub const NS_HEARTBEAT: &str = "urn:x-cast:com.google.cast.tp.heartbeat";
pub const NS_RECEIVER: &str = "urn:x-cast:com.google.cast.receiver";
pub const NS_MEDIA: &str = "urn:x-cast:com.google.cast.media";
pub const NS_FLOW_CUSTOM: &str = "urn:x-cast:com.dollhousedeviants.flow";

/// Maximum CastV2 protobuf frame accepted from a peer (1 MiB).
const MAX_FRAME_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CastStage {
    Discovery,
    Connect,
    Load,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastErrorPayload {
    pub stage: CastStage,
    pub message: String,
}

impl CastErrorPayload {
    #[must_use]
    pub fn new(stage: CastStage, message: impl Into<String>) -> Self {
        Self {
            stage,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for CastErrorPayload {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.stage, self.message)
    }
}

impl std::error::Error for CastErrorPayload {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CastPayload {
    Utf8(String),
    Binary(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CastMessage {
    pub protocol_version: u32,
    pub source_id: String,
    pub destination_id: String,
    pub namespace: String,
    pub payload: CastPayload,
}

impl CastMessage {
    #[must_use]
    pub fn utf8(
        source_id: impl Into<String>,
        destination_id: impl Into<String>,
        namespace: impl Into<String>,
        payload: impl Into<String>,
    ) -> Self {
        Self {
            protocol_version: 0,
            source_id: source_id.into(),
            destination_id: destination_id.into(),
            namespace: namespace.into(),
            payload: CastPayload::Utf8(payload.into()),
        }
    }

    #[must_use]
    pub fn json_payload(&self) -> Option<Value> {
        match &self.payload {
            CastPayload::Utf8(text) => serde_json::from_str(text).ok(),
            CastPayload::Binary(_) => None,
        }
    }

    /// Encode this `CastMessage` into raw protobuf wire bytes (without the 4-byte length prefix).
    #[must_use]
    pub fn encode_proto(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(128);
        // Field 1: protocol_version (varint, required)
        write_tag(&mut out, 1, 0);
        write_varint(&mut out, u64::from(self.protocol_version));
        // Field 2: source_id (string, required)
        write_bytes_field(&mut out, 2, self.source_id.as_bytes());
        // Field 3: destination_id (string, required)
        write_bytes_field(&mut out, 3, self.destination_id.as_bytes());
        // Field 4: namespace (string, required)
        write_bytes_field(&mut out, 4, self.namespace.as_bytes());
        // Field 5: payload_type (varint, required) + Field 6/7 payload
        match &self.payload {
            CastPayload::Utf8(s) => {
                write_tag(&mut out, 5, 0);
                write_varint(&mut out, 0);
                write_bytes_field(&mut out, 6, s.as_bytes());
            }
            CastPayload::Binary(b) => {
                write_tag(&mut out, 5, 0);
                write_varint(&mut out, 1);
                write_bytes_field(&mut out, 7, b);
            }
        }
        out
    }

    /// Decode a `CastMessage` from raw protobuf wire bytes.
    pub fn decode_proto(mut input: &[u8]) -> Result<Self, String> {
        let mut protocol_version = 0u32;
        let mut source_id = String::new();
        let mut destination_id = String::new();
        let mut namespace = String::new();
        let mut payload_type = 0u64;
        let mut payload_utf8: Option<String> = None;
        let mut payload_binary: Option<Vec<u8>> = None;

        while !input.is_empty() {
            let tag = read_varint(&mut input)?;
            let field_num = tag >> 3;
            let wire_type = tag & 0x07;
            match (field_num, wire_type) {
                (1, 0) => {
                    let v = read_varint(&mut input)?;
                    protocol_version = u32::try_from(v).map_err(|_| "invalid protocol_version")?;
                }
                (2, 2) => {
                    let bytes = read_len_delimited(&mut input)?;
                    source_id =
                        String::from_utf8(bytes.to_vec()).map_err(|_| "non-UTF8 source_id")?;
                }
                (3, 2) => {
                    let bytes = read_len_delimited(&mut input)?;
                    destination_id =
                        String::from_utf8(bytes.to_vec()).map_err(|_| "non-UTF8 destination_id")?;
                }
                (4, 2) => {
                    let bytes = read_len_delimited(&mut input)?;
                    namespace =
                        String::from_utf8(bytes.to_vec()).map_err(|_| "non-UTF8 namespace")?;
                }
                (5, 0) => {
                    payload_type = read_varint(&mut input)?;
                }
                (6, 2) => {
                    let bytes = read_len_delimited(&mut input)?;
                    let text =
                        String::from_utf8(bytes.to_vec()).map_err(|_| "non-UTF8 payload_utf8")?;
                    payload_utf8 = Some(text);
                }
                (7, 2) => {
                    let bytes = read_len_delimited(&mut input)?;
                    payload_binary = Some(bytes.to_vec());
                }
                (_, 0) => {
                    let _ = read_varint(&mut input)?;
                }
                (_, 2) => {
                    let _ = read_len_delimited(&mut input)?;
                }
                (_, 1) => {
                    if input.len() < 8 {
                        return Err("truncated 64-bit field".to_string());
                    }
                    input = &input[8..];
                }
                (_, 5) => {
                    if input.len() < 4 {
                        return Err("truncated 32-bit field".to_string());
                    }
                    input = &input[4..];
                }
                _ => return Err(format!("unsupported protobuf wire type {wire_type}")),
            }
        }

        if source_id.is_empty() || destination_id.is_empty() || namespace.is_empty() {
            return Err("CastMessage missing required routing fields".to_string());
        }

        let payload = if payload_type == 1 {
            CastPayload::Binary(payload_binary.unwrap_or_default())
        } else {
            CastPayload::Utf8(payload_utf8.unwrap_or_default())
        };

        Ok(Self {
            protocol_version,
            source_id,
            destination_id,
            namespace,
            payload,
        })
    }
}

fn write_tag(buf: &mut Vec<u8>, field_num: u64, wire_type: u64) {
    write_varint(buf, (field_num << 3) | wire_type);
}

fn write_varint(buf: &mut Vec<u8>, mut val: u64) {
    loop {
        let mut byte = (val & 0x7f) as u8;
        val >>= 7;
        if val != 0 {
            byte |= 0x80;
        }
        buf.push(byte);
        if val == 0 {
            break;
        }
    }
}

fn write_bytes_field(buf: &mut Vec<u8>, field_num: u64, data: &[u8]) {
    write_tag(buf, field_num, 2);
    write_varint(buf, data.len() as u64);
    buf.extend_from_slice(data);
}

fn read_varint(input: &mut &[u8]) -> Result<u64, String> {
    let mut result = 0u64;
    let mut shift = 0u32;
    loop {
        if input.is_empty() {
            return Err("unexpected EOF reading varint".to_string());
        }
        let byte = input[0];
        *input = &input[1..];
        result |= u64::from(byte & 0x7f)
            .checked_shl(shift)
            .ok_or_else(|| "varint overflow".to_string())?;
        if byte & 0x80 == 0 {
            return Ok(result);
        }
        shift += 7;
        if shift >= 64 {
            return Err("varint too long".to_string());
        }
    }
}

fn read_len_delimited<'a>(input: &mut &'a [u8]) -> Result<&'a [u8], String> {
    let len = usize::try_from(read_varint(input)?).map_err(|_| "length overflow")?;
    if input.len() < len {
        return Err("unexpected EOF reading length-delimited field".to_string());
    }
    let (head, rest) = input.split_at(len);
    *input = rest;
    Ok(head)
}

pub async fn write_cast_message<W: AsyncWrite + Unpin>(
    writer: &mut W,
    msg: &CastMessage,
) -> std::io::Result<()> {
    let body = msg.encode_proto();
    let len = u32::try_from(body.len()).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "CastMessage too large")
    })?;
    writer.write_all(&len.to_be_bytes()).await?;
    writer.write_all(&body).await?;
    writer.flush().await?;
    Ok(())
}

pub async fn read_cast_message<R: AsyncRead + Unpin>(
    reader: &mut R,
) -> std::io::Result<CastMessage> {
    let mut len_buf = [0u8; 4];
    reader.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len == 0 || len > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("invalid CastMessage frame length: {len}"),
        ));
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).await?;
    CastMessage::decode_proto(&body)
        .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))
}

// ---------------------------------------------------------------------------
// Typed protocol message builders
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CastMediaKind {
    Audio,
    Video,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastMediaMetadata {
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub artwork_url: Option<String>,
    pub media_kind: CastMediaKind,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastQueuePreviewItem {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub artwork_url: Option<String>,
    pub is_current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastCustomState {
    pub shuffle: bool,
    pub repeat_mode: String,
    pub media_kind: CastMediaKind,
    #[serde(default)]
    pub queue_index: usize,
    #[serde(default)]
    pub queue_total: usize,
    #[serde(default)]
    pub queue_preview: Vec<CastQueuePreviewItem>,
}

/// Ensure every LOAD has non-empty title & artist so the receiver never renders
/// a bare app-name / line-in fallback screen.
#[must_use]
pub fn build_cast_metadata_json(meta: &CastMediaMetadata, resolved_artwork: Option<&str>) -> Value {
    let title = {
        let trimmed = meta.title.trim();
        if trimmed.is_empty() {
            "Untitled Track"
        } else {
            trimmed
        }
    };
    let artist = {
        let trimmed = meta.artist.trim();
        if trimmed.is_empty() {
            "Unknown Artist"
        } else {
            trimmed
        }
    };
    let images: Vec<Value> = resolved_artwork
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(|u| json!([{ "url": u }]))
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();

    match meta.media_kind {
        CastMediaKind::Audio => {
            // metadataType 3 = MusicTrackMediaMetadata
            let mut obj = json!({
                "metadataType": 3,
                "title": title,
                "artist": artist,
                "albumArtist": artist,
                "images": images,
            });
            if let Some(album) = meta
                .album
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                obj["albumName"] = json!(album);
            }
            obj
        }
        CastMediaKind::Video => {
            // metadataType 0 = GenericMediaMetadata
            json!({
                "metadataType": 0,
                "title": title,
                "subtitle": artist,
                "images": images,
            })
        }
    }
}

#[must_use]
pub fn connect_msg(destination_id: &str) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        destination_id,
        NS_CONNECTION,
        json!({ "type": "CONNECT" }).to_string(),
    )
}

#[must_use]
pub fn close_msg(destination_id: &str) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        destination_id,
        NS_CONNECTION,
        json!({ "type": "CLOSE" }).to_string(),
    )
}

#[must_use]
pub fn ping_msg() -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_HEARTBEAT,
        json!({ "type": "PING" }).to_string(),
    )
}

#[must_use]
pub fn pong_msg() -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_HEARTBEAT,
        json!({ "type": "PONG" }).to_string(),
    )
}

#[must_use]
pub fn launch_msg(app_id: &str, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_RECEIVER,
        json!({
            "type": "LAUNCH",
            "appId": app_id,
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn get_receiver_status_msg(request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_RECEIVER,
        json!({
            "type": "GET_STATUS",
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn set_volume_msg(level: f64, muted: bool, request_id: u64) -> CastMessage {
    let clamped = level.clamp(0.0, 1.0);
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_RECEIVER,
        json!({
            "type": "SET_VOLUME",
            "volume": {
                "level": clamped,
                "muted": muted,
            },
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn stop_app_msg(session_id: &str, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        RECEIVER_ID,
        NS_RECEIVER,
        json!({
            "type": "STOP",
            "sessionId": session_id,
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn load_media_msg(
    transport_id: &str,
    content_url: &str,
    content_type: &str,
    metadata: &CastMediaMetadata,
    resolved_artwork: Option<&str>,
    start_time_seconds: f64,
    autoplay: bool,
    request_id: u64,
) -> CastMessage {
    let mut media = json!({
        "contentId": content_url,
        "contentType": content_type,
        "streamType": "BUFFERED",
        "metadata": build_cast_metadata_json(metadata, resolved_artwork),
    });
    if let Some(duration) = metadata
        .duration_seconds
        .filter(|d| d.is_finite() && *d > 0.0)
    {
        media["duration"] = json!(duration);
    }

    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "LOAD",
            "requestId": request_id,
            "autoplay": autoplay,
            "currentTime": start_time_seconds.max(0.0),
            "media": media,
        })
        .to_string(),
    )
}

#[must_use]
pub fn media_play_msg(transport_id: &str, media_session_id: i64, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "PLAY",
            "mediaSessionId": media_session_id,
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn media_pause_msg(transport_id: &str, media_session_id: i64, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "PAUSE",
            "mediaSessionId": media_session_id,
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn media_seek_msg(
    transport_id: &str,
    media_session_id: i64,
    current_time: f64,
    request_id: u64,
) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "SEEK",
            "mediaSessionId": media_session_id,
            "currentTime": current_time.max(0.0),
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn media_stop_msg(transport_id: &str, media_session_id: i64, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "STOP",
            "mediaSessionId": media_session_id,
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn media_get_status_msg(transport_id: &str, request_id: u64) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_MEDIA,
        json!({
            "type": "GET_STATUS",
            "requestId": request_id,
        })
        .to_string(),
    )
}

#[must_use]
pub fn flow_state_msg(transport_id: &str, state: &CastCustomState) -> CastMessage {
    CastMessage::utf8(
        SENDER_ID,
        transport_id,
        NS_FLOW_CUSTOM,
        json!({
            "type": "FLOW_STATE",
            "brand": "Flow — Dollhouse Deviants Tuned",
            "shuffle": state.shuffle,
            "repeatMode": state.repeat_mode,
            "mediaKind": state.media_kind,
            "queueIndex": state.queue_index,
            "queueTotal": state.queue_total,
            "queuePreview": state.queue_preview,
        })
        .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cast_message_protobuf_roundtrip_utf8() {
        let msg = launch_msg(FLOW_CAST_APP_ID, 42);
        let bytes = msg.encode_proto();
        let decoded = CastMessage::decode_proto(&bytes).expect("decode CastMessage");
        assert_eq!(decoded, msg);
        let json = decoded.json_payload().expect("valid JSON");
        assert_eq!(json["type"], "LAUNCH");
        assert_eq!(json["appId"], "E5A55C89");
        assert_eq!(json["requestId"], 42);
    }

    #[test]
    fn cast_message_protobuf_roundtrip_binary() {
        let msg = CastMessage {
            protocol_version: 0,
            source_id: "sender-0".to_string(),
            destination_id: "receiver-0".to_string(),
            namespace: NS_CONNECTION.to_string(),
            payload: CastPayload::Binary(vec![0xde, 0xad, 0xbe, 0xef]),
        };
        let encoded = msg.encode_proto();
        let decoded = CastMessage::decode_proto(&encoded).expect("decode binary CastMessage");
        assert_eq!(decoded, msg);
    }

    #[test]
    fn load_media_audio_populates_music_track_metadata() {
        let meta = CastMediaMetadata {
            title: "Velvet Static".to_string(),
            artist: "Dollhouse Deviants".to_string(),
            album: Some("After Hours".to_string()),
            artwork_url: Some("http://192.168.1.10:50000/cast/tok/i/cover.jpg".to_string()),
            media_kind: CastMediaKind::Audio,
            duration_seconds: Some(214.5),
        };
        let msg = load_media_msg(
            "transport-1",
            "http://192.168.1.10:50000/cast/tok/m/stream/abc",
            "audio/mp4",
            &meta,
            meta.artwork_url.as_deref(),
            12.0,
            true,
            7,
        );
        let payload = msg.json_payload().expect("JSON payload");
        assert_eq!(payload["type"], "LOAD");
        assert_eq!(payload["currentTime"], 12.0);
        assert_eq!(payload["media"]["metadata"]["metadataType"], 3);
        assert_eq!(payload["media"]["metadata"]["title"], "Velvet Static");
        assert_eq!(payload["media"]["metadata"]["artist"], "Dollhouse Deviants");
        assert_eq!(payload["media"]["metadata"]["albumName"], "After Hours");
        assert_eq!(
            payload["media"]["metadata"]["images"][0]["url"],
            "http://192.168.1.10:50000/cast/tok/i/cover.jpg"
        );
    }

    #[test]
    fn load_media_video_populates_generic_metadata_and_avoids_blank_fields() {
        let meta = CastMediaMetadata {
            title: "   ".to_string(),
            artist: "".to_string(),
            album: None,
            artwork_url: None,
            media_kind: CastMediaKind::Video,
            duration_seconds: None,
        };
        let msg = load_media_msg(
            "transport-2",
            "http://192.168.1.10:50000/cast/tok/m/stream/vid",
            "video/mp4",
            &meta,
            None,
            0.0,
            true,
            9,
        );
        let payload = msg.json_payload().expect("JSON payload");
        assert_eq!(payload["media"]["metadata"]["metadataType"], 0);
        assert_eq!(payload["media"]["metadata"]["title"], "Untitled Track");
        assert_eq!(payload["media"]["metadata"]["subtitle"], "Unknown Artist");
    }

    #[tokio::test]
    async fn framed_read_write_roundtrip() {
        let (mut client, mut server) = tokio::io::duplex(4096);
        let sent = set_volume_msg(0.65, false, 3);
        write_cast_message(&mut client, &sent).await.unwrap();
        let received = read_cast_message(&mut server).await.unwrap();
        assert_eq!(received, sent);
    }
}
