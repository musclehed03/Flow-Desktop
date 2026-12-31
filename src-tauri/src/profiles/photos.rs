//! Profile photos: a 256 px square WebP at `profile_avatars/<id>.webp`, as on
//! Android. The `image` crate writes lossless WebP only, so the files are larger than Android's;
//! the format and path are the same.
//!
//! The square used to be an unconditional centre crop (`resize_to_fill`), which cut the
//! top and bottom off any non-square picture with no way to choose otherwise (founder
//! report 2026-12-31: a portrait photo lost its head and legs). A photo now carries a
//! [`PhotoFrame`] — fill (crop) or fit (whole picture, letterboxed onto transparency so
//! the avatar's colour shows through), plus zoom and a focal position — and the picked
//! original is kept, downscaled, at `profile_avatars/<id>.source.webp` so the framing
//! can be changed later without picking the file again. Photos set before framing
//! existed have no source; they keep rendering as-is and ask for a fresh pick to reframe.

use std::path::{Path, PathBuf};

use base64::Engine;
use image::ImageEncoder;
use image::imageops::FilterType;
use serde::Deserialize;

use crate::errors::{AppError, AppResult};

pub const SIZE: u32 = 256;
/// Larger pictures are refused before decoding.
pub const MAX_INPUT_BYTES: u64 = 15 * 1024 * 1024;
/// The kept original's longest edge; plenty for a 256 px avatar and its reframes.
pub const SOURCE_MAX_EDGE: u32 = 1024;
/// Thumbnail longest edge for the in-app picture grid.
pub const THUMB_MAX_EDGE: u32 = 192;
/// Extensions the picture grid offers (what `image` is built to decode).
pub const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
/// How many pictures one folder listing returns at most (newest first).
pub const MAX_BROWSE_ENTRIES: usize = 400;

pub fn path(app_data_dir: &Path, id: &str) -> PathBuf {
    app_data_dir
        .join("profile_avatars")
        .join(format!("{id}.webp"))
}

pub fn source_path(app_data_dir: &Path, id: &str) -> PathBuf {
    app_data_dir
        .join("profile_avatars")
        .join(format!("{id}.source.webp"))
}

/// How a picked picture is framed into the avatar square. Sent by the frontend
/// with every photo command; defaults reproduce the historical centre crop.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoFrame {
    /// "fill" crops to fill the square; "fit" shows the whole picture.
    #[serde(default = "fill_fit")]
    pub fit: PhotoFit,
    /// 1.0 is the natural scale for the chosen fit; larger zooms in,
    /// smaller zooms out (letterboxing further in fill mode).
    #[serde(default = "one")]
    pub zoom: f64,
    /// Focal position, 0..=1 per axis (0.5 = centre): which part of the
    /// picture the square centres on when cropped, or where the picture
    /// sits inside the letterbox when smaller than the square.
    #[serde(default = "half")]
    pub x: f64,
    #[serde(default = "half")]
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PhotoFit {
    Fill,
    Fit,
}

fn fill_fit() -> PhotoFit {
    PhotoFit::Fill
}
fn one() -> f64 {
    1.0
}
fn half() -> f64 {
    0.5
}

impl Default for PhotoFrame {
    fn default() -> Self {
        Self {
            fit: PhotoFit::Fill,
            zoom: 1.0,
            x: 0.5,
            y: 0.5,
        }
    }
}

impl PhotoFrame {
    /// Out-of-range values from any caller land on the nearest sane framing.
    #[must_use]
    pub fn clamped(self) -> Self {
        Self {
            fit: self.fit,
            zoom: if self.zoom.is_finite() {
                self.zoom.clamp(0.2, 4.0)
            } else {
                1.0
            },
            x: if self.x.is_finite() {
                self.x.clamp(0.0, 1.0)
            } else {
                0.5
            },
            y: if self.y.is_finite() {
                self.y.clamp(0.0, 1.0)
            } else {
                0.5
            },
        }
    }
}

fn load(bytes: &[u8]) -> AppResult<image::DynamicImage> {
    image::load_from_memory(bytes).map_err(|_| AppError::ProfilePhotoInvalid("unreadable".into()))
}

fn encode_webp(rgba: &image::RgbaImage) -> AppResult<Vec<u8>> {
    let mut webp = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut webp)
        .write_image(
            rgba.as_raw(),
            rgba.width(),
            rgba.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|error| AppError::ProfilePhotoInvalid(error.to_string()))?;
    Ok(webp)
}

/// Render `picture` into the avatar square under `frame`. Pure pixel math,
/// kept free of IO so tests can pin the geometry: fill crops around the
/// focal point, fit letterboxes the whole picture, and any area the picture
/// does not cover stays transparent (the avatar circle's colour shows).
#[must_use]
pub fn render_framed(picture: &image::DynamicImage, frame: PhotoFrame) -> image::RgbaImage {
    let frame = frame.clamped();
    let (w, h) = (picture.width().max(1), picture.height().max(1));
    let size = SIZE as f64;
    let base = match frame.fit {
        PhotoFit::Fill => f64::max(size / f64::from(w), size / f64::from(h)),
        PhotoFit::Fit => f64::min(size / f64::from(w), size / f64::from(h)),
    };
    let scale = base * frame.zoom;
    let scaled_w = ((f64::from(w) * scale).round() as u32).max(1);
    let scaled_h = ((f64::from(h) * scale).round() as u32).max(1);
    let resized = picture
        .resize_exact(scaled_w, scaled_h, FilterType::Lanczos3)
        .to_rgba8();

    let mut canvas = image::RgbaImage::new(SIZE, SIZE);
    // Where the scaled picture's top-left lands on the canvas: negative when
    // it overflows (crop), positive when it letterboxes.
    let dx = ((size - f64::from(scaled_w)) * frame.x).round() as i64;
    let dy = ((size - f64::from(scaled_h)) * frame.y).round() as i64;
    let src_x = u32::try_from((-dx).max(0)).unwrap_or(0);
    let src_y = u32::try_from((-dy).max(0)).unwrap_or(0);
    let dst_x = u32::try_from(dx.max(0)).unwrap_or(0);
    let dst_y = u32::try_from(dy.max(0)).unwrap_or(0);
    let copy_w = scaled_w
        .saturating_sub(src_x)
        .min(SIZE.saturating_sub(dst_x));
    let copy_h = scaled_h
        .saturating_sub(src_y)
        .min(SIZE.saturating_sub(dst_y));
    if copy_w > 0 && copy_h > 0 {
        let region = image::imageops::crop_imm(&resized, src_x, src_y, copy_w, copy_h).to_image();
        image::imageops::replace(&mut canvas, &region, i64::from(dst_x), i64::from(dst_y));
    }
    canvas
}

/// Centre-crops and scales any picture `image` can read to the avatar square
/// (the default framing; kept for callers that predate framing).
pub fn encode(bytes: &[u8]) -> AppResult<Vec<u8>> {
    encode_framed(bytes, PhotoFrame::default())
}

/// The avatar square for `bytes` under an explicit framing.
pub fn encode_framed(bytes: &[u8], frame: PhotoFrame) -> AppResult<Vec<u8>> {
    let picture = load(bytes)?;
    encode_webp(&render_framed(&picture, frame))
}

/// The kept original: the picture downscaled to [`SOURCE_MAX_EDGE`] on its
/// longest edge (never upscaled), so a later reframe starts from the whole
/// picture instead of the cropped square.
pub fn encode_source(bytes: &[u8]) -> AppResult<Vec<u8>> {
    let picture = load(bytes)?;
    let (w, h) = (picture.width(), picture.height());
    let kept = if w.max(h) > SOURCE_MAX_EDGE {
        picture.resize(SOURCE_MAX_EDGE, SOURCE_MAX_EDGE, FilterType::Lanczos3)
    } else {
        picture
    };
    encode_webp(&kept.to_rgba8())
}

/// Reframe the kept original into a fresh avatar square.
pub fn encode_from_source(source_webp: &[u8], frame: PhotoFrame) -> AppResult<Vec<u8>> {
    let picture = load(source_webp)?;
    encode_webp(&render_framed(&picture, frame))
}

/// A small JPEG `data:` URL for the picture grid — decoded and downscaled,
/// never the full-size original.
pub fn thumbnail_data_url(bytes: &[u8]) -> AppResult<String> {
    let picture = load(bytes)?;
    let thumb = picture.thumbnail(THUMB_MAX_EDGE, THUMB_MAX_EDGE);
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 78)
        .encode_image(&thumb)
        .map_err(|error| AppError::ProfilePhotoInvalid(error.to_string()))?;
    Ok(format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(jpeg)
    ))
}

fn write_atomic(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let temp = target.with_extension("webp.tmp");
    std::fs::write(&temp, bytes)?;
    std::fs::rename(temp, target)
}

pub fn save(app_data_dir: &Path, id: &str, webp: &[u8]) -> std::io::Result<()> {
    write_atomic(&path(app_data_dir, id), webp)
}

pub fn save_source(app_data_dir: &Path, id: &str, webp: &[u8]) -> std::io::Result<()> {
    write_atomic(&source_path(app_data_dir, id), webp)
}

pub fn load_source(app_data_dir: &Path, id: &str) -> Option<Vec<u8>> {
    std::fs::read(source_path(app_data_dir, id)).ok()
}

/// A rendered WebP as a `data:` URL (the asset protocol isn't enabled).
#[must_use]
pub fn webp_data_url(webp: &[u8]) -> String {
    format!(
        "data:image/webp;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(webp)
    )
}

/// The photo as a `data:` URL; the asset protocol isn't enabled.
pub fn data_url(app_data_dir: &Path, id: &str) -> Option<String> {
    let bytes = std::fs::read(path(app_data_dir, id)).ok()?;
    Some(webp_data_url(&bytes))
}

pub fn remove(app_data_dir: &Path, id: &str) -> std::io::Result<()> {
    for target in [path(app_data_dir, id), source_path(app_data_dir, id)] {
        match std::fs::remove_file(target) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
    }
    Ok(())
}

/// One picture in a browsed folder.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseEntry {
    pub path: PathBuf,
    pub name: String,
}

/// Image files directly inside `folder`, newest first, capped. Non-image
/// files and subfolders are skipped; an unreadable folder yields an empty
/// list rather than an error (the grid shows its empty state).
#[must_use]
pub fn browse_folder(folder: &Path) -> Vec<BrowseEntry> {
    let mut found: Vec<(std::time::SystemTime, BrowseEntry)> = Vec::new();
    let Ok(read) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    for entry in read.flatten() {
        let path = entry.path();
        let is_image = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                IMAGE_EXTENSIONS
                    .iter()
                    .any(|known| ext.eq_ignore_ascii_case(known))
            });
        if !is_image || !path.is_file() {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        found.push((
            modified,
            BrowseEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path,
            },
        ));
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.truncate(MAX_BROWSE_ENTRIES);
    found.into_iter().map(|(_, entry)| entry).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes(image: &image::DynamicImage) -> Vec<u8> {
        let mut png = Vec::new();
        image
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        png
    }

    /// Left half red, right half blue, 640x360.
    fn two_tone() -> image::DynamicImage {
        let mut img = image::RgbaImage::new(640, 360);
        for (x, _y, pixel) in img.enumerate_pixels_mut() {
            *pixel = if x < 320 {
                image::Rgba([220, 30, 30, 255])
            } else {
                image::Rgba([30, 30, 220, 255])
            };
        }
        image::DynamicImage::ImageRgba8(img)
    }

    #[test]
    fn any_picture_becomes_a_256_square_webp() {
        let wide = image::RgbImage::from_pixel(640, 360, image::Rgb([200, 40, 40]));
        let webp = encode(&png_bytes(&image::DynamicImage::ImageRgb8(wide))).unwrap();
        let decoded = image::load_from_memory_with_format(&webp, image::ImageFormat::WebP).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (SIZE, SIZE));
    }

    #[test]
    fn something_that_is_not_a_picture_is_refused() {
        assert!(matches!(
            encode(b"not a picture"),
            Err(AppError::ProfilePhotoInvalid(_))
        ));
    }

    #[test]
    fn fit_shows_the_whole_picture_letterboxed() {
        // A wide red picture under "fit": the middle band is red, the
        // letterbox bands above and below stay transparent — nothing cropped.
        let wide = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            640,
            360,
            image::Rgba([220, 30, 30, 255]),
        ));
        let framed = render_framed(
            &wide,
            PhotoFrame {
                fit: PhotoFit::Fit,
                ..Default::default()
            },
        );
        assert_eq!(framed.get_pixel(128, 128).0, [220, 30, 30, 255]);
        assert_eq!(
            framed.get_pixel(128, 4).0[3],
            0,
            "top letterbox stays transparent"
        );
        assert_eq!(
            framed.get_pixel(128, 251).0[3],
            0,
            "bottom letterbox stays transparent"
        );
        // The full width is used: no side crop either.
        assert_eq!(framed.get_pixel(2, 128).0, [220, 30, 30, 255]);
    }

    #[test]
    fn fill_centre_crops_as_before() {
        let framed = render_framed(&two_tone(), PhotoFrame::default());
        // Centre crop of a 640x360 into a square keeps the middle: the
        // canvas centre sits on the red/blue boundary.
        assert_eq!(framed.get_pixel(10, 128).0, [220, 30, 30, 255]);
        assert_eq!(framed.get_pixel(245, 128).0, [30, 30, 220, 255]);
        assert_eq!(
            framed.get_pixel(128, 4).0[3],
            255,
            "fill covers the whole square"
        );
    }

    #[test]
    fn focal_point_moves_the_fill_crop() {
        // The fill-scaled picture is 455 px wide for a 256 canvas, so the
        // crop window slides 199 px between focal extremes — enough to move
        // the red/blue boundary (scaled x ≈ 228) across mid-canvas points.
        let left = render_framed(
            &two_tone(),
            PhotoFrame {
                x: 0.0,
                ..Default::default()
            },
        );
        assert_eq!(
            left.get_pixel(200, 128).0,
            [220, 30, 30, 255],
            "focal left: window starts at the picture's left edge"
        );
        let right = render_framed(
            &two_tone(),
            PhotoFrame {
                x: 1.0,
                ..Default::default()
            },
        );
        assert_eq!(
            right.get_pixel(100, 128).0,
            [30, 30, 220, 255],
            "focal right: window ends at the picture's right edge"
        );
    }

    #[test]
    fn zoom_out_in_fill_mode_reveals_the_whole_picture() {
        // The founder case: zooming out far enough in fill mode must show
        // the entire wide picture, letterboxed, instead of a crop.
        let framed = render_framed(
            &two_tone(),
            PhotoFrame {
                zoom: 0.5,
                ..Default::default()
            },
        );
        assert_eq!(framed.get_pixel(128, 128).0[3], 255);
        assert_eq!(framed.get_pixel(128, 4).0[3], 0);
        assert_eq!(framed.get_pixel(20, 128).0, [220, 30, 30, 255]);
        assert_eq!(framed.get_pixel(235, 128).0, [30, 30, 220, 255]);
    }

    #[test]
    fn source_keeps_the_whole_picture_downscaled() {
        let big = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            2400,
            1200,
            image::Rgba([10, 200, 10, 255]),
        ));
        let source = encode_source(&png_bytes(&big)).unwrap();
        let decoded =
            image::load_from_memory_with_format(&source, image::ImageFormat::WebP).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (1024, 512));
        // And a reframe from the source can still produce the square.
        let reframed = encode_from_source(
            &source,
            PhotoFrame {
                fit: PhotoFit::Fit,
                ..Default::default()
            },
        )
        .unwrap();
        let square =
            image::load_from_memory_with_format(&reframed, image::ImageFormat::WebP).unwrap();
        assert_eq!((square.width(), square.height()), (SIZE, SIZE));
    }

    #[test]
    fn thumbnail_is_small_and_a_data_url() {
        let url = thumbnail_data_url(&png_bytes(&two_tone())).unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,"));
        assert!(url.len() < 120_000, "thumbnail stays small: {}", url.len());
    }

    #[test]
    fn frame_values_clamp_to_sane_ranges() {
        let frame = PhotoFrame {
            fit: PhotoFit::Fill,
            zoom: 99.0,
            x: -3.0,
            y: f64::NAN,
        }
        .clamped();
        assert_eq!(frame.zoom, 4.0);
        assert_eq!(frame.x, 0.0);
        assert_eq!(frame.y, 0.5);
    }
}
