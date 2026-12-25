//! Reading tags and star ratings, and writing ratings.

use crate::moves::lock_files;
use lofty::config::{ParseOptions, WriteOptions};
use lofty::error::{ErrorKind, LoftyError};
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::id3::v2::{Frame, FrameFlags, Id3v2Tag, PopularimeterFrame};
use lofty::mpeg::MpegFile;
use lofty::picture::{MimeType, PictureType};
use lofty::prelude::{Accessor, ItemKey, TagExt};
use lofty::probe::Probe;
use lofty::tag::ItemValue;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::os::macos::fs::FileTimesExt;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// POPM byte per star count, the Windows Media Player scale most players read.
const POPM_BY_STARS: [u8; 6] = [0, 1, 64, 128, 196, 255];

/// How far past the tag to look for the first audio frame.
const MAX_JUNK_BYTES: usize = 64 * 1024;

const POPM_EMAIL: &str = "Windows Media Player 9 Series";

#[derive(Clone, Serialize)]
pub(crate) struct TagField {
    key: String,
    value: String,
}

#[derive(Clone, Serialize)]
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
    pub(crate) path: String,
    pub(crate) stars: u8,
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

#[tauri::command(async)]
pub(crate) fn set_track_rating(request: RatingRequest) -> Result<u8, String> {
    let _lock = lock_files();
    save_rating(request)
}

/// `set_track_rating` for a caller that holds the lock.
pub(crate) fn save_rating(request: RatingRequest) -> Result<u8, String> {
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
    if !path.is_file() {
        return Err("Source file no longer exists.".to_string());
    }
    write_mp3_rating(path, request.stars).map_err(|e| format!("Could not save rating: {e}"))?;
    Ok(request.stars)
}

pub(crate) fn write_mp3_rating(path: &Path, stars: u8) -> lofty::error::Result<()> {
    rewrite_id3(path, |tag| {
        tag.retain(|frame| frame.id_str() != "POPM");
        if stars > 0 {
            tag.insert(Frame::Popularimeter(PopularimeterFrame::new(
                POPM_EMAIL.to_string(),
                POPM_BY_STARS[stars as usize],
                0,
            )));
        }
    })
}

/// Replaces only the ID3v2 tag. lofty's own save gives up when more than 1024 junk bytes follow the
/// tag, and empties the file before rewriting it. Only the tag is held in memory: a set is huge.
pub(crate) fn rewrite_id3(
    path: &Path,
    change: impl FnOnce(&mut Id3v2Tag),
) -> lofty::error::Result<()> {
    // Resolved, because replacing a symlink would leave the file it points to unchanged.
    let path = &fs::canonicalize(path)?;
    let mut source = fs::File::open(path)?;
    let options = ParseOptions::new().max_junk_bytes(MAX_JUNK_BYTES);
    let probe = Probe::new(BufReader::new(&source)).options(options);
    if !matches!(
        probe.guess_file_type()?.file_type(),
        Some(FileType::Mpeg | FileType::Aac)
    ) {
        return Err(LoftyError::new(ErrorKind::UnknownFormat));
    }

    source.rewind()?;
    let mut file = MpegFile::read_from(&mut BufReader::new(&source), ParseOptions::new())?;
    let mut tag = file.remove_id3v2().unwrap_or_default();
    change(&mut tag);
    let mut new_tag = Vec::new();
    tag.dump_to(&mut new_tag, WriteOptions::default())?;

    let mut header = Vec::with_capacity(10);
    source.rewind()?;
    (&source).take(10).read_to_end(&mut header)?;
    source.seek(SeekFrom::Start(id3v2_len(&header) as u64))?;
    replace_file(path, |partial| {
        partial.write_all(&new_tag)?;
        std::io::copy(&mut source, partial).map(drop)
    })?;
    Ok(())
}

/// Writes a new file next to the original and swaps it in, so a failure leaves the original in place.
fn replace_file(
    path: &Path,
    write: impl FnOnce(&mut fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let created = fs::metadata(path)?.created();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let partial = path.with_file_name(format!(".cratekeeper-{nanos}.partial"));
    // Carries over permissions and Finder tags. Some shares refuse them; the file is saved anyway.
    let _ = fs::copy(path, &partial);
    let result = fs::File::options()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&partial)
        .and_then(|mut file| {
            write(&mut file)?;
            if let Ok(created) = created {
                let _ = file.set_times(fs::FileTimes::new().set_created(created));
            }
            file.sync_all()
        })
        .and_then(|()| fs::rename(&partial, path));
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// Length of the ID3v2 tag, from the first 10 bytes of the file; 0 without one.
pub(crate) fn id3v2_len(bytes: &[u8]) -> usize {
    let Some([b'I', b'D', b'3', _, _, flags, size @ ..]) = bytes.first_chunk::<10>() else {
        return 0;
    };
    let size = size
        .iter()
        .fold(0, |len, byte| len << 7 | usize::from(byte & 0x7F));
    let footer = if flags & 0x10 != 0 { 10 } else { 0 };
    10 + size + footer
}

fn systemtime_to_epoch(ts: SystemTime) -> Option<i64> {
    ts.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

/// A picture bigger than this is left out, so a list does not pull megabytes.
const MAX_COVER_BYTES: usize = 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Cover {
    mime: String,
    /// Base64.
    data: String,
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (u32::from(*b) << (16 - 8 * i)));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The front cover embedded in a file (else its first picture). `None` when there is none, when
/// the file can't be read or when the picture is over 1 MB: a missing cover is never an error.
// async: reads a file, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn track_cover(path: String) -> Result<Option<Cover>, String> {
    let options = ParseOptions::new().read_properties(false);
    let Ok(tagged) = Probe::open(&path).and_then(|probe| probe.options(options).read()) else {
        return Ok(None);
    };
    let pictures = || tagged.tags().iter().flat_map(|tag| tag.pictures());
    let front = pictures().find(|picture| picture.pic_type() == PictureType::CoverFront);
    Ok(front
        .or_else(|| pictures().next())
        .filter(|picture| picture.data().len() <= MAX_COVER_BYTES)
        .map(|picture| Cover {
            mime: picture
                .mime_type()
                .map_or("image/jpeg", MimeType::as_str)
                .to_string(),
            data: base64(picture.data()),
        }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::run_after_lock;
    use crate::test_support::text;
    use lofty::config::{ParseOptions, WriteOptions};
    use lofty::file::AudioFile;
    use lofty::id3::v2::PopularimeterFrame;
    use lofty::mpeg::MpegFile;
    use lofty::picture::Picture;
    use lofty::prelude::{Accessor, TagExt};
    use lofty::tag::ItemValue;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::time::Duration;

    #[test]
    fn base64_matches_the_rfc_4648_vectors() {
        for (plain, coded) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(plain.as_bytes()), coded);
        }
    }

    fn cover_path(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "cratekeeper-cover-{name}-{}.mp3",
            std::process::id()
        ));
        crate::test_support::write_tagged_mp3(&path, "A", "T", 1);
        path
    }

    fn mp3_with_picture(name: &str, kind: PictureType, bytes: Vec<u8>) -> PathBuf {
        let path = cover_path(name);
        let mut tag = lofty::id3::v2::Id3v2Tag::new();
        tag.insert_picture(Picture::new_unchecked(
            kind,
            Some(MimeType::Png),
            None,
            bytes,
        ));
        tag.save_to_path(&path, WriteOptions::default()).unwrap();
        path
    }

    #[test]
    fn a_front_cover_is_returned_with_its_mime_and_bytes() {
        let path = mp3_with_picture("front", PictureType::CoverFront, b"foobar".to_vec());
        let cover = track_cover(text(&path)).unwrap().unwrap();
        assert_eq!(
            cover,
            Cover {
                mime: "image/png".into(),
                data: "Zm9vYmFy".into()
            }
        );
    }

    #[test]
    fn a_file_without_a_picture_has_no_cover() {
        assert_eq!(track_cover(text(&cover_path("none"))), Ok(None));
    }

    #[test]
    fn a_broken_tag_or_missing_file_has_no_cover_and_no_error() {
        let path = cover_path("broken");
        fs::write(&path, b"ID3\x04\x00\x00\x00\x00\x00\x20garbage").unwrap();
        assert_eq!(track_cover(text(&path)), Ok(None));
        assert_eq!(track_cover("/nonexistent/x.mp3".into()), Ok(None));
    }

    #[test]
    fn a_picture_over_one_megabyte_is_left_out() {
        let path = mp3_with_picture("big", PictureType::CoverFront, vec![0; MAX_COVER_BYTES + 1]);
        assert_eq!(track_cover(text(&path)), Ok(None));
    }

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

    /// An MP3 titled "Keep me" in its own folder, with `junk` zero bytes between tag and audio.
    fn titled_mp3(name: &str, junk: usize) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cratekeeper-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mut tag = lofty::id3::v2::Id3v2Tag::default();
        tag.set_title("Keep me".to_string());
        let mut bytes = Vec::new();
        tag.dump_to(&mut bytes, WriteOptions::default()).unwrap();
        bytes.resize(bytes.len() + junk, 0);
        bytes.extend(audio());
        let path = dir.join("track.mp3");
        fs::write(&path, bytes).unwrap();
        path
    }

    fn audio() -> Vec<u8> {
        let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
        frame.resize(417, 0);
        frame.repeat(20)
    }

    #[test]
    fn rating_saves_when_junk_separates_the_tag_from_the_audio() {
        let path = titled_mp3("junk", 1041);
        for stars in [4, 2, 0] {
            write_mp3_rating(&path, stars).unwrap();
            assert_eq!(file_stars(&path), stars);
            let info = track_info_from_path(&path);
            assert_eq!(info.title.as_deref(), Some("Keep me"));
            let mut rest = vec![0; 1041];
            rest.extend(audio());
            let bytes = fs::read(&path).unwrap();
            assert_eq!(bytes[id3v2_len(&bytes)..], rest);
        }
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn rating_keeps_the_creation_date() {
        let path = titled_mp3("created", 0);
        let created = UNIX_EPOCH + Duration::from_secs(1_500_000_000);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_created(created))
            .unwrap();
        write_mp3_rating(&path, 3).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().created().unwrap(), created);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_rating_waits_for_other_file_changes() {
        let path = titled_mp3("wait-rating", 0);
        let request = RatingRequest {
            path: path.to_string_lossy().to_string(),
            stars: 3,
        };
        assert_eq!(run_after_lock(|| set_track_rating(request)), Ok(3));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn failed_rating_leaves_the_file_as_it_was() {
        let path = titled_mp3("failed", 0);
        let dir = path.parent().unwrap();
        let before = fs::read(&path).unwrap();
        // No new file can be created here, so the rating must not touch the original either.
        fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).unwrap();
        let result = write_mp3_rating(&path, 3);
        fs::set_permissions(dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_rewritten_tag_leaves_the_audio_byte_identical() {
        let path = titled_mp3("stream", 0);
        // Larger than any copy buffer, every frame different, with an ID3v1 tag at the end.
        let mut audio = Vec::new();
        for n in 0..1000u32 {
            let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
            frame.extend(n.to_le_bytes());
            frame.resize(417, 1);
            audio.extend(frame);
        }
        audio.extend(b"TAG");
        audio.resize(audio.len() + 125, 0);
        let mut bytes = fs::read(&path).unwrap();
        bytes.truncate(id3v2_len(&bytes));
        bytes.extend(&audio);
        fs::write(&path, bytes).unwrap();

        rewrite_id3(&path, |tag| {
            tag.set_title("Longer than before ".repeat(500))
        })
        .unwrap();

        let bytes = fs::read(&path).unwrap();
        assert_eq!(bytes[id3v2_len(&bytes)..], audio);
        let title = track_info_from_path(&path).title.unwrap();
        assert!(title.starts_with("Longer than before"));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_write_that_fails_halfway_leaves_the_original_and_no_partial_file() {
        let path = titled_mp3("halfway", 0);
        let before = fs::read(&path).unwrap();
        let result = replace_file(&path, |file| {
            file.write_all(b"ID3")?;
            Err(std::io::Error::other("disk full"))
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn rating_refuses_another_format_named_mp3() {
        let path = titled_mp3("disguised", 0);
        let mut wav = b"RIFF\x00\x00\x00\x00WAVEfmt ".to_vec();
        wav.extend(audio());
        fs::write(&path, &wav).unwrap();
        assert!(write_mp3_rating(&path, 3).is_err());
        assert_eq!(fs::read(&path).unwrap(), wav);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
