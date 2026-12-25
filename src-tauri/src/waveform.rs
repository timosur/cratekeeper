//! The player's 3-band overview.

use crate::tags::id3v2_len;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::{Mutex, PoisonError};

/// What the players draw, and how long the audio is, so a phone can play it without loading it all.
#[derive(serde::Serialize, Debug)]
pub(crate) struct Overview {
    pub(crate) bands: Vec<u8>,
    pub(crate) seconds: f64,
}

/// rekordbox's 3-band overview (`PWV6`, 1,200 columns of low/mid/high) for the player, computed the way rbxport does.
#[tauri::command]
pub(crate) async fn track_waveform(path: String) -> Result<Overview, String> {
    tauri::async_runtime::spawn_blocking(move || overview(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) fn overview(path: &Path) -> Result<Overview, String> {
    let compute = |path: &Path| {
        three_band_overview(path).map_err(|e| format!("Could not draw waveform: {e}"))
    };
    match std::env::var_os("HOME") {
        Some(home) => cached(
            path,
            &Path::new(&home).join(CACHE),
            REMEMBERED_OVER,
            compute,
        ),
        None => compute(path),
    }
}

/// The app's cache folder; the identifier is the one in `tauri.conf.json`.
const CACHE: &str = "Library/Caches/timosur.genre-sorter/waveforms";
/// Only recordings are this big; a track is drawn quickly enough each time.
const REMEMBERED_OVER: u64 = 50_000_000;
/// 1,200 columns of three bands.
const BANDS: usize = 1200 * 3;

/// `compute` of a file over `min_size` bytes, kept in `folder` for the next time.
/// A cache that can't be read or written only costs computing again.
fn cached(
    path: &Path,
    folder: &Path,
    min_size: u64,
    compute: impl Fn(&Path) -> Result<Overview, String>,
) -> Result<Overview, String> {
    // A second request for the same recording waits and then finds the first one's result.
    static COMPUTING: Mutex<()> = Mutex::new(());
    let Some(entry) = entry_name(path, min_size).map(|name| folder.join(name)) else {
        return compute(path);
    };
    // Looked up without the lock too, so a remembered one never waits for another being drawn.
    if let Some(found) = read_entry(&entry) {
        return Ok(found);
    }
    let _computing = COMPUTING.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(found) = read_entry(&entry) {
        return Ok(found);
    }
    let overview = compute(path)?;
    write_entry(&entry, &overview);
    Ok(overview)
}

/// Names the audio, not the file: its length after the ID3 tag and a hash of its start, so tags and
/// names can change. `None` for a file that is not to be remembered.
fn entry_name(path: &Path, min_size: u64) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    if size <= min_size {
        return None;
    }
    let mut header = Vec::with_capacity(10);
    (&mut file).take(10).read_to_end(&mut header).ok()?;
    let audio_at = id3v2_len(&header) as u64;
    file.seek(SeekFrom::Start(audio_at)).ok()?;
    let mut start = Vec::new();
    file.take(64 * 1024).read_to_end(&mut start).ok()?;
    let hash: String = Sha256::digest(&start)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Some(format!("{}-{hash}", size.saturating_sub(audio_at)))
}

/// An entry is the length in seconds and the bands; anything of another size is damaged.
fn read_entry(entry: &Path) -> Option<Overview> {
    if fs::metadata(entry).ok()?.len() != (8 + BANDS) as u64 {
        return None;
    }
    let bytes = fs::read(entry).ok()?;
    let (seconds, bands) = bytes.split_first_chunk::<8>()?;
    (bands.len() == BANDS).then(|| Overview {
        bands: bands.to_vec(),
        seconds: f64::from_le_bytes(*seconds),
    })
}

/// Written under another name first, so an entry is never read half written.
fn write_entry(entry: &Path, overview: &Overview) {
    let Some(folder) = entry.parent() else {
        return;
    };
    let partial = entry.with_extension(format!("{}.partial", std::process::id()));
    let bytes = [&overview.seconds.to_le_bytes()[..], &overview.bands].concat();
    let written = fs::create_dir_all(folder)
        .and_then(|()| fs::write(&partial, bytes))
        .and_then(|()| fs::rename(&partial, entry));
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
}

fn three_band_overview(path: &Path) -> Result<Overview, symphonia::core::errors::Error> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::errors::Error;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::probe::Hint;

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let source = MediaSourceStream::new(Box::new(fs::File::open(path)?), Default::default());
    let mut format = symphonia::default::get_probe()
        .format(&hint, source, &Default::default(), &Default::default())?
        .format;
    let track = format
        .default_track()
        .ok_or(Error::Unsupported("no audio track"))?;
    let track_id = track.id;
    let mut decoder =
        symphonia::default::get_codecs().make(&track.codec_params, &Default::default())?;
    let mut creator = None;
    let mut counted = 0;
    let mut rate = 0;
    let mut frames = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(Error::DecodeError(_)) => continue, // a corrupt frame, skip it like players do
            Err(e) => return Err(e),
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut samples = SampleBuffer::<i16>::new(decoded.capacity() as u64, spec);
        samples.copy_interleaved_ref(decoded);
        frames.clear();
        frames.extend(
            samples
                .samples()
                .chunks_exact(channels)
                .map(|f| [f[0], f[channels.min(2) - 1]]),
        );
        counted += frames.len() as u64;
        rate = spec.rate;
        creator
            .get_or_insert_with(|| rbl_analysis::wave_creator::WaveCreator::new(spec.rate))
            .push(&frames);
    }
    let creator = creator.ok_or(Error::Unsupported("no audio decoded"))?;
    Ok(Overview {
        bands: creator.finish().pwv6,
        seconds: counted as f64 / f64::from(rate.max(1)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tags::write_mp3_rating;
    use crate::test_support::{temp_root, write_mp3, write_tags};
    use lofty::tag::TagType;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn three_band_overview_has_1200_columns() {
        let path =
            std::env::temp_dir().join(format!("cratekeeper-wave-{}.wav", std::process::id()));
        // One second of a 440 Hz tone, 16-bit stereo, so every band has something to show.
        let frames: Vec<i16> = (0..44_100)
            .flat_map(|i| {
                let v =
                    ((i as f64 * 440.0 * std::f64::consts::TAU / 44_100.0).sin() * 12_000.0) as i16;
                [v, v]
            })
            .collect();
        let data_len = (frames.len() * 2) as u32;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data_len).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(44_100u32.to_le_bytes());
        wav.extend((44_100u32 * 4).to_le_bytes());
        wav.extend(4u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(data_len.to_le_bytes());
        frames.iter().for_each(|s| wav.extend(s.to_le_bytes()));
        fs::write(&path, wav).unwrap();

        let found = three_band_overview(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(found.seconds, 1.0);
        let bands = found.bands;
        assert_eq!(bands.len(), 1200 * 3);
        assert!(bands.iter().any(|&b| b > 0));
    }

    /// An overview that counts how often it was computed.
    fn counted(count: &AtomicUsize) -> impl Fn(&Path) -> Result<Overview, String> + '_ {
        |_| {
            count.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(50));
            Ok(Overview {
                bands: vec![7; BANDS],
                seconds: 3600.5,
            })
        }
    }

    /// A temp folder with a recording and the place for its remembered overview.
    fn recording(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = temp_root(name);
        let set = root.join("set.mp3");
        write_mp3(&set, 0);
        (set, root.join("waveforms"), root)
    }

    fn entries(folder: &Path) -> Vec<PathBuf> {
        fs::read_dir(folder)
            .map(|found| found.map(|e| e.unwrap().path()).collect())
            .unwrap_or_default()
    }

    #[test]
    fn a_long_recording_is_drawn_once_also_after_new_tags_and_a_new_name() {
        let (set, folder, root) = recording("wave-once");
        let count = AtomicUsize::new(0);
        cached(&set, &folder, 1000, counted(&count)).unwrap();
        let again = cached(&set, &folder, 1000, counted(&count)).unwrap();
        assert_eq!((again.seconds, again.bands), (3600.5, vec![7; BANDS]));

        write_mp3_rating(&set, 4).unwrap();
        write_tags(&set, TagType::Id3v2, "Marsh", "A longer name than before");
        let renamed = root.join("2024-11-22 einstein.mp3");
        fs::rename(&set, &renamed).unwrap();
        cached(&renamed, &folder, 1000, counted(&count)).unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 1);
        assert_eq!(entries(&folder).len(), 1);
    }

    #[test]
    fn other_audio_of_the_same_length_is_drawn_anew() {
        let (set, folder, _) = recording("wave-other");
        let count = AtomicUsize::new(0);
        cached(&set, &folder, 1000, counted(&count)).unwrap();
        let mut bytes = fs::read(&set).unwrap();
        let in_the_audio = bytes.len() - 80_000;
        bytes[in_the_audio] = 1;
        fs::write(&set, bytes).unwrap();
        cached(&set, &folder, 1000, counted(&count)).unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_damaged_remembered_overview_is_drawn_again_and_replaced() {
        let (set, folder, _) = recording("wave-damaged");
        let count = AtomicUsize::new(0);
        cached(&set, &folder, 1000, counted(&count)).unwrap();
        let entry = entries(&folder).remove(0);
        fs::write(&entry, b"cut off").unwrap();
        let found = cached(&set, &folder, 1000, counted(&count)).unwrap();
        assert_eq!(found.bands.len(), BANDS);
        cached(&set, &folder, 1000, counted(&count)).unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_folder_that_cannot_be_written_leaves_drawing_as_before() {
        let (set, folder, _) = recording("wave-unwritable");
        fs::write(&folder, "a file where the folder should be").unwrap();
        let count = AtomicUsize::new(0);
        for _ in 0..2 {
            let found = cached(&set, &folder, 1000, counted(&count)).unwrap();
            assert_eq!(found.seconds, 3600.5);
        }
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_short_track_is_not_remembered() {
        let (set, folder, _) = recording("wave-short");
        let count = AtomicUsize::new(0);
        cached(&set, &folder, 1_000_000, counted(&count)).unwrap();
        cached(&set, &folder, 1_000_000, counted(&count)).unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 2);
        assert!(!folder.exists());
    }

    #[test]
    fn two_requests_at_once_draw_a_long_recording_once() {
        let (set, folder, _) = recording("wave-twice");
        let count = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..2 {
                scope.spawn(|| cached(&set, &folder, 1000, counted(&count)).unwrap());
            }
        });
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
