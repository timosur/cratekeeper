//! Reading tags and star ratings, and writing ratings.

use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::id3::v2::{Frame, FrameFlags, PopularimeterFrame};
use lofty::mpeg::MpegFile;
use lofty::prelude::{Accessor, ItemKey};
use lofty::probe::Probe;
use lofty::tag::ItemValue;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// POPM byte per star count, the Windows Media Player scale most players read.
const POPM_BY_STARS: [u8; 6] = [0, 1, 64, 128, 196, 255];

const POPM_EMAIL: &str = "Windows Media Player 9 Series";

#[derive(Serialize)]
pub(crate) struct TagField {
    key: String,
    value: String,
}

#[derive(Serialize)]
pub(crate) struct TrackInfo {
    pub(crate) path: String,
    pub(crate) file_name: String,
    pub(crate) extension: String,
    pub(crate) size_bytes: u64,
    pub(crate) created_epoch: i64,
    pub(crate) modified_epoch: i64,
    pub(crate) duration_seconds: Option<f64>,
    pub(crate) bitrate_kbps: Option<u32>,
    pub(crate) title: Option<String>,
    pub(crate) artist: Option<String>,
    pub(crate) album: Option<String>,
    pub(crate) genre: Option<String>,
    pub(crate) year: Option<String>,
    pub(crate) bpm: Option<String>,
    pub(crate) musical_key: Option<String>,
    /// 0–5 stars.
    pub(crate) rating: u8,
    pub(crate) tags: Vec<TagField>,
}

#[derive(Deserialize)]
pub(crate) struct RatingRequest {
    path: String,
    stars: u8,
}

pub(crate) fn track_info_from_path(path: &Path) -> TrackInfo {
    let metadata = fs::metadata(path).ok();
    let created_epoch = metadata
        .as_ref()
        .and_then(|m| m.created().ok())
        .or_else(|| metadata.as_ref().and_then(|m| m.modified().ok()))
        .and_then(systemtime_to_epoch)
        .unwrap_or(0);
    let modified_epoch = metadata
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(systemtime_to_epoch)
        .unwrap_or(0);

    let file_name = path
        .file_name()
        .map(|v| v.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());

    let extension = path
        .extension()
        .map(|v| v.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut info = TrackInfo {
        path: path.to_string_lossy().to_string(),
        file_name,
        extension,
        size_bytes: metadata.map(|m| m.len()).unwrap_or(0),
        created_epoch,
        modified_epoch,
        duration_seconds: None,
        bitrate_kbps: None,
        title: None,
        artist: None,
        album: None,
        genre: None,
        year: None,
        bpm: None,
        musical_key: None,
        rating: file_stars(path),
        tags: Vec::new(),
    };

    if let Ok(tagged_file) = Probe::open(path).and_then(|probe| probe.read()) {
        info.duration_seconds = Some(tagged_file.properties().duration().as_secs_f64());
        info.bitrate_kbps = tagged_file.properties().audio_bitrate();
        let mut seen_tags = HashSet::new();

        for tag in tagged_file.tags() {
            if info.title.is_none() {
                info.title = tag.title().map(|v| v.to_string());
            }
            if info.artist.is_none() {
                info.artist = tag.artist().map(|v| v.to_string());
            }
            if info.album.is_none() {
                info.album = tag.album().map(|v| v.to_string());
            }
            if info.genre.is_none() {
                info.genre = tag.genre().map(|v| v.to_string());
            }
            if info.year.is_none() {
                info.year = tag.year().map(|v| v.to_string());
            }

            if info.bpm.is_none() {
                // lofty maps ID3 TBPM / MP4 tmpo to IntegerBpm, not Bpm
                info.bpm = tag
                    .get_string(&ItemKey::Bpm)
                    .or_else(|| tag.get_string(&ItemKey::IntegerBpm))
                    .map(|v| v.to_string());
            }
            if info.musical_key.is_none() {
                info.musical_key = tag.get_string(&ItemKey::InitialKey).map(|v| v.to_string());
            }

            for item in tag.items() {
                let key = format!("{:?}", item.key());
                let value = item
                    .value()
                    .text()
                    .or_else(|| item.value().locator())
                    .map(|v| v.to_string())
                    .unwrap_or_default();
                if value.trim().is_empty() {
                    continue;
                }
                if seen_tags.insert((key.clone(), value.clone())) {
                    info.tags.push(TagField { key, value });
                }
            }
        }
    }

    info
}

fn popm_stars(rating: u8) -> u8 {
    match rating {
        0 => 0,
        1..=63 => 1,
        64..=127 => 2,
        128..=195 => 3,
        196..=254 => 4,
        255 => 5,
    }
}

/// ID3v2 POPM (raw frame) or a text rating: 0–5 as stars, else 0–100.
fn stars_from_tag(value: &ItemValue) -> Option<u8> {
    match value {
        ItemValue::Binary(bytes) => {
            let popm = PopularimeterFrame::parse(&mut &bytes[..], FrameFlags::default()).ok()?;
            Some(popm_stars(popm.rating))
        }
        ItemValue::Text(text) => {
            let n: u32 = text.trim().parse().ok()?;
            Some(if n <= 5 {
                n as u8
            } else {
                ((n + 10) / 20).min(5) as u8
            })
        }
        _ => None,
    }
}

pub(crate) fn file_stars(path: &Path) -> u8 {
    // lofty's generic Tag leaves POPM out, so MP3s are read through the ID3v2 tag itself.
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
    {
        return fs::File::open(path)
            .ok()
            .and_then(|mut f| MpegFile::read_from(&mut f, ParseOptions::new()).ok())
            .and_then(|file| {
                file.id3v2()?.into_iter().find_map(|frame| match frame {
                    Frame::Popularimeter(popm) => Some(popm_stars(popm.rating)),
                    _ => None,
                })
            })
            .unwrap_or(0);
    }
    Probe::open(path)
        .and_then(|probe| probe.read())
        .ok()
        .and_then(|file| {
            file.tags().iter().find_map(|tag| {
                tag.get(&ItemKey::Popularimeter)
                    .and_then(|item| stars_from_tag(item.value()))
            })
        })
        .unwrap_or(0)
}

#[tauri::command]
pub(crate) fn set_track_rating(request: RatingRequest) -> Result<u8, String> {
    let path = Path::new(&request.path);
    if request.stars > 5 {
        return Err("Rating must be 0 to 5 stars.".to_string());
    }
    // shortcut: MP3 only, via the ID3v2 API that keeps every other frame (cues, Serato data); add per-format writers if other formats need ratings.
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"))
    {
        return Err("Star ratings can only be saved to MP3 files.".to_string());
    }
    write_mp3_rating(path, request.stars).map_err(|e| format!("Could not save rating: {e}"))?;
    Ok(request.stars)
}

pub(crate) fn write_mp3_rating(path: &Path, stars: u8) -> lofty::error::Result<()> {
    let mut file = MpegFile::read_from(&mut fs::File::open(path)?, ParseOptions::new())?;
    let mut tag = file.remove_id3v2().unwrap_or_default();
    tag.retain(|frame| frame.id_str() != "POPM");
    if stars > 0 {
        tag.insert(Frame::Popularimeter(PopularimeterFrame::new(
            POPM_EMAIL.to_string(),
            POPM_BY_STARS[stars as usize],
            0,
        )));
    }
    file.set_id3v2(tag);
    file.save_to_path(path, WriteOptions::default())
}

fn systemtime_to_epoch(ts: SystemTime) -> Option<i64> {
    ts.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::config::{ParseOptions, WriteOptions};
    use lofty::file::AudioFile;
    use lofty::id3::v2::PopularimeterFrame;
    use lofty::mpeg::MpegFile;
    use lofty::prelude::Accessor;
    use lofty::tag::ItemValue;
    use std::fs;

    #[test]
    fn star_ratings_read_from_popm_and_text() {
        for (stars, byte) in POPM_BY_STARS.iter().enumerate() {
            let popm = PopularimeterFrame::new(POPM_EMAIL.to_string(), *byte, 0);
            let value = ItemValue::Binary(popm.as_bytes().unwrap());
            assert_eq!(stars_from_tag(&value), Some(stars as u8));
        }
        assert_eq!(stars_from_tag(&ItemValue::Text("4".into())), Some(4));
        assert_eq!(stars_from_tag(&ItemValue::Text("60".into())), Some(3));
        assert_eq!(stars_from_tag(&ItemValue::Text("100".into())), Some(5));
        assert_eq!(stars_from_tag(&ItemValue::Text("x".into())), None);
    }

    #[test]
    fn mp3_rating_round_trips_and_keeps_other_tags() {
        let dir = std::env::temp_dir().join(format!("cratekeeper-mp3-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("track.mp3");
        // MPEG-1 Layer III, 128 kbps, 44.1 kHz: 417-byte frames of silence.
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        fs::write(&path, frame.repeat(20)).unwrap();

        let mut file =
            MpegFile::read_from(&mut fs::File::open(&path).unwrap(), ParseOptions::new()).unwrap();
        let mut tag = lofty::id3::v2::Id3v2Tag::default();
        tag.set_title("Keep me".to_string());
        file.set_id3v2(tag);
        file.save_to_path(&path, WriteOptions::default()).unwrap();

        set_track_rating(RatingRequest {
            path: path.to_string_lossy().to_string(),
            stars: 4,
        })
        .unwrap();
        assert_eq!(file_stars(&path), 4);
        assert_eq!(
            track_info_from_path(&path).title.as_deref(),
            Some("Keep me")
        );

        set_track_rating(RatingRequest {
            path: path.to_string_lossy().to_string(),
            stars: 0,
        })
        .unwrap();
        assert_eq!(file_stars(&path), 0);

        let wav = dir.join("track.wav");
        assert!(set_track_rating(RatingRequest {
            path: wav.to_string_lossy().to_string(),
            stars: 3
        })
        .is_err());

        fs::remove_dir_all(dir).unwrap();
    }
}
