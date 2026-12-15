//! Bounded mDNS (`_googlecast._tcp.local.`) discovery for Google Cast receivers.
//! Runs on demand when the user opens the device picker and shuts down the
//! mDNS browse immediately when the bounded window elapses.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};

use super::protocol::{CastErrorPayload, CastStage};

pub const GOOGLE_CAST_SERVICE_TYPE: &str = "_googlecast._tcp.local.";
pub const DEFAULT_DISCOVERY_TIMEOUT: Duration = Duration::from_secs(4);
const MAX_DISCOVERY_TIMEOUT: Duration = Duration::from_secs(10);

/// Capability bits from the Chromecast mDNS `ca` TXT record.
const CAPABILITY_VIDEO_OUT: u32 = 1 << 0;
const CAPABILITY_AUDIO_OUT: u32 = 1 << 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CastDevice {
    pub id: String,
    pub name: String,
    pub model: String,
    pub host: String,
    pub port: u16,
    pub supports_video: bool,
    pub supports_audio: bool,
}

/// Parse a `CastDevice` from mDNS TXT fields and resolved IP/port.
#[must_use]
pub fn device_from_txt(
    fullname: &str,
    host: IpAddr,
    port: u16,
    txt: &BTreeMap<String, String>,
) -> CastDevice {
    let id = txt
        .get("id")
        .map(String::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fullname)
        .to_string();
    let name = txt
        .get("fn")
        .map(String::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| fullname.split('.').next().unwrap_or("Cast Device"))
        .to_string();
    let model = txt
        .get("md")
        .map(String::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Chromecast")
        .to_string();

    let caps = txt
        .get("ca")
        .and_then(|raw| raw.parse::<u32>().ok())
        .unwrap_or(CAPABILITY_VIDEO_OUT | CAPABILITY_AUDIO_OUT);
    let supports_video = (caps & CAPABILITY_VIDEO_OUT) != 0;
    let supports_audio = (caps & CAPABILITY_AUDIO_OUT) != 0 || supports_video;

    CastDevice {
        id,
        name,
        model,
        host: host.to_string(),
        port: if port == 0 { 8009 } else { port },
        supports_video,
        supports_audio,
    }
}

/// Discover Google Cast devices on the local network for a bounded duration.
pub async fn discover_devices(
    timeout: Duration,
) -> Result<Vec<CastDevice>, CastErrorPayload> {
    let bounded = timeout.clamp(Duration::from_millis(500), MAX_DISCOVERY_TIMEOUT);
    tokio::task::spawn_blocking(move || discover_blocking(bounded))
        .await
        .map_err(|err| {
            CastErrorPayload::new(
                CastStage::Discovery,
                format!("Cast discovery task failed: {err}"),
            )
        })?
}

fn discover_blocking(timeout: Duration) -> Result<Vec<CastDevice>, CastErrorPayload> {
    let daemon = ServiceDaemon::new().map_err(|err| {
        CastErrorPayload::new(
            CastStage::Discovery,
            format!("Could not start mDNS browser for _googlecast._tcp: {err}"),
        )
    })?;

    let receiver = daemon.browse(GOOGLE_CAST_SERVICE_TYPE).map_err(|err| {
        let _ = daemon.shutdown();
        CastErrorPayload::new(
            CastStage::Discovery,
            format!("Could not browse _googlecast._tcp: {err}"),
        )
    })?;

    let deadline = Instant::now() + timeout;
    let mut devices: BTreeMap<String, CastDevice> = BTreeMap::new();

    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        if remaining.is_zero() {
            break;
        }
        let wait = remaining.min(Duration::from_millis(250));
        match receiver.recv_timeout(wait) {
            Ok(ServiceEvent::ServiceResolved(info)) => {
                let Some(ip) = pick_preferred_ip(&info) else {
                    continue;
                };
                let mut txt = BTreeMap::new();
                for prop in info.get_properties().iter() {
                    txt.insert(prop.key().to_string(), prop.val_str().to_string());
                }
                let device = device_from_txt(info.get_fullname(), ip, info.get_port(), &txt);
                devices.insert(device.id.clone(), device);
            }
            Ok(_) => {}
            Err(flume_err) => {
                if flume_err.to_string().contains("Disconnected") {
                    break;
                }
            }
        }
    }

    let _ = daemon.stop_browse(GOOGLE_CAST_SERVICE_TYPE);
    let _ = daemon.shutdown();

    let mut list: Vec<CastDevice> = devices.into_values().collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(list)
}

fn pick_preferred_ip(info: &mdns_sd::ResolvedService) -> Option<IpAddr> {
    // Prefer IPv4 private addresses because CastV2 & LAN relay run over IPv4 LAN.
    let v4 = info
        .get_addresses_v4()
        .into_iter()
        .next()
        .map(IpAddr::V4);
    if v4.is_some() {
        return v4;
    }
    info.get_addresses()
        .iter()
        .next()
        .map(mdns_sd::ScopedIp::to_ip_addr)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn parses_chromecast_video_device_txt() {
        let mut txt = BTreeMap::new();
        txt.insert("id".to_string(), "abcd1234".to_string());
        txt.insert("fn".to_string(), "Living Room TV".to_string());
        txt.insert("md".to_string(), "Chromecast Ultra".to_string());
        txt.insert("ca".to_string(), "4101".to_string()); // video + audio

        let dev = device_from_txt(
            "Chromecast-abcd._googlecast._tcp.local.",
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 42)),
            8009,
            &txt,
        );
        assert_eq!(dev.id, "abcd1234");
        assert_eq!(dev.name, "Living Room TV");
        assert_eq!(dev.model, "Chromecast Ultra");
        assert_eq!(dev.host, "192.168.1.42");
        assert_eq!(dev.port, 8009);
        assert!(dev.supports_video);
        assert!(dev.supports_audio);
    }

    #[test]
    fn parses_audio_only_cast_speaker_txt() {
        let mut txt = BTreeMap::new();
        txt.insert("id".to_string(), "spk99".to_string());
        txt.insert("fn".to_string(), "Bedroom Speaker".to_string());
        txt.insert("md".to_string(), "Nest Audio".to_string());
        txt.insert("ca".to_string(), "4".to_string()); // audio only (bit 2)

        let dev = device_from_txt(
            "Nest-Audio._googlecast._tcp.local.",
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 15)),
            0,
            &txt,
        );
        assert_eq!(dev.port, 8009);
        assert!(!dev.supports_video);
        assert!(dev.supports_audio);
    }
}
