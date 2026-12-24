//! The player's 3-band overview.

use std::fs;
use std::io::ErrorKind;
use std::path::Path;

/// rekordbox's 3-band overview (`PWV6`, 1,200 columns of low/mid/high) for the player, computed the way rbxport does.
#[tauri::command]
pub(crate) async fn track_waveform(path: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        three_band_overview(Path::new(&path)).map_err(|e| format!("Could not draw waveform: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn three_band_overview(path: &Path) -> Result<Vec<u8>, symphonia::core::errors::Error> {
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
        creator
            .get_or_insert_with(|| rbl_analysis::wave_creator::WaveCreator::new(spec.rate))
            .push(&frames);
    }
    let creator = creator.ok_or(Error::Unsupported("no audio decoded"))?;
    Ok(creator.finish().pwv6)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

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

        let bands = three_band_overview(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(bands.len(), 1200 * 3);
        assert!(bands.iter().any(|&b| b > 0));
    }
}
