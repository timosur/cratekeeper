//! Cutting a snippet.

use crate::vinyl::drafts::{
    draft_dir, file_in_draft, load_this_draft, lock_drafts, millis, save_draft, Draft,
};
use crate::vinyl::tools::{last_error_line, tool};
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

/// A part of a file in the draft folder that becomes a track's snippet.
#[derive(Deserialize)]
pub(crate) struct Cut {
    pub(crate) root: String,
    pub(crate) id: String,
    /// The draft and the track the caller means, the track by its position as the caller last saved
    /// it; what has taken their place is not touched. Its title or artist may have been corrected.
    pub(crate) created: u64,
    pub(crate) track: usize,
    pub(crate) position: String,
    pub(crate) source: String,
    pub(crate) start: f64,
    /// None: up to the end of the audio.
    pub(crate) end: Option<f64>,
}

/// Cuts the part into the track's snippet and returns the updated draft.
#[tauri::command(async)]
pub(crate) fn vinyl_cut(request: Cut) -> Result<Draft, String> {
    let Cut {
        root,
        id,
        created,
        track,
        position,
        source,
        start,
        end,
    } = request;
    let bad_end = end.is_some_and(|end| !end.is_finite() || end <= start);
    if !start.is_finite() || start < 0.0 || bad_end {
        return Err("Select a part of the audio first.".to_string());
    }
    let root = PathBuf::from(root);
    load_this_draft(&root, &id, created)?;
    let source = file_in_draft(&root, &id, &source)?;
    let dir = draft_dir(&root, &id)?;
    let stamp = millis();
    // Not named snippet-* until the draft points to it: saving an edit meanwhile would delete it.
    let target = dir.join(format!("cut-{stamp}.mp3"));
    let output = Command::new(tool("ffmpeg")?)
        .args(["-hide_banner", "-y", "-ss", &format!("{start:.3}")])
        .args(
            end.map(|end| ["-to".to_string(), format!("{end:.3}")])
                .into_iter()
                .flatten(),
        )
        .arg("-i")
        .arg(&source)
        .args(["-vn", "-codec:a", "libmp3lame", "-b:a", "320k"])
        .arg(&target)
        .output()
        .map_err(|e| format!("Could not run ffmpeg: {e}"))?;
    if !output.status.success() {
        let _ = fs::remove_file(&target);
        return Err(format!(
            "Saving the snippet failed: {}",
            last_error_line(&output.stderr)
        ));
    }
    // Loaded only now, so edits saved while ffmpeg ran are kept.
    let _drafts = lock_drafts();
    let mut draft = load_this_draft(&root, &id, created)?;
    // Changed elsewhere: the number would name another track, and replace its snippet.
    if draft.tracks.get(track).map(|found| &found.position) != Some(&position) {
        let _ = fs::remove_file(&target);
        return Err("This draft was changed on another device. Open it again.".to_string());
    }
    let name = format!("snippet-{stamp}.mp3");
    fs::rename(&target, dir.join(&name)).map_err(|e| format!("Could not save the snippet: {e}"))?;
    draft.tracks[track].snippet = Some(name);
    draft.revision += 1;
    save_draft(&root, &draft)?;
    Ok(draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;
    use crate::vinyl::drafts::{load_draft, lock_drafts, DraftTrack};
    use crate::vinyl::recording::{parse_audio_inputs, AudioInput};
    use crate::vinyl::tools::find_tool;
    use std::path::Path;

    /// All of `source` for the first track of draft 000001, made at 0.
    fn whole(root: &Path, source: &Path, position: &str) -> Cut {
        Cut {
            root: root.to_string_lossy().to_string(),
            id: "000001".into(),
            created: 0,
            track: 0,
            position: position.into(),
            source: source.to_string_lossy().to_string(),
            start: 0.0,
            end: None,
        }
    }

    #[test]
    fn a_failed_cut_keeps_the_previous_snippet() {
        if find_tool("ffmpeg").is_none() {
            return;
        }
        let root = temp_root("cut-fails");
        let draft = Draft {
            id: "000001".into(),
            tracks: vec![DraftTrack {
                snippet: Some("snippet-1.mp3".into()),
                ..Default::default()
            }],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        let dir = draft_dir(&root, "000001").unwrap();
        fs::write(dir.join("snippet-1.mp3"), b"previous").unwrap();
        let source = dir.join("source-2.m4a");
        fs::write(&source, b"not audio").unwrap();

        let error = vinyl_cut(whole(&root, &source, &draft.tracks[0].position)).unwrap_err();

        assert!(error.starts_with("Saving the snippet failed"), "{error}");
        let kept = load_draft(&root, "000001").unwrap().tracks[0]
            .snippet
            .clone();
        assert_eq!(kept.as_deref(), Some("snippet-1.mp3"));
        assert_eq!(fs::read(dir.join("snippet-1.mp3")).unwrap(), b"previous");
        assert!(fs::read_dir(&dir).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("cut-")));
    }

    #[test]
    fn an_edit_saved_while_a_snippet_is_cut_is_kept() {
        if find_tool("ffmpeg").is_none() {
            return;
        }
        let root = temp_root("cut-edit");
        let mut draft = Draft {
            id: "000001".into(),
            tracks: vec![DraftTrack::default()],
            ..Default::default()
        };
        save_draft(&root, &draft).unwrap();
        let source = draft_dir(&root, "000001").unwrap().join("source-1.wav");
        let made = Command::new(find_tool("ffmpeg").unwrap())
            .args(["-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1"])
            .arg(&source)
            .status()
            .unwrap();
        assert!(made.success());

        let cut = std::thread::scope(|scope| {
            let held = lock_drafts();
            let cutting = scope.spawn(|| vinyl_cut(whole(&root, &source, "")));
            std::thread::sleep(std::time::Duration::from_millis(500));
            assert!(!cutting.is_finished(), "saved without the drafts lock");
            draft.title = "Edited".into();
            draft.revision = 1;
            save_draft(&root, &draft).unwrap();
            drop(held);
            cutting.join().unwrap().unwrap()
        });

        assert_eq!((cut.title.as_str(), cut.revision), ("Edited", 2));
        assert!(cut.tracks[0].snippet.is_some());
        assert_eq!(load_draft(&root, "000001").unwrap(), cut);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn audio_inputs_are_parsed() {
        let log = "[AVFoundation indev @ 0x1] AVFoundation video devices:\n[AVFoundation indev @ 0x1] [0] FaceTime HD Camera\n[AVFoundation indev @ 0x1] AVFoundation audio devices:\n[AVFoundation indev @ 0x1] [0] MacBook Pro Microphone\n[AVFoundation indev @ 0x1] [1] Audio Interface\n";
        assert_eq!(
            parse_audio_inputs(log),
            vec![
                AudioInput {
                    index: 0,
                    name: "MacBook Pro Microphone".into()
                },
                AudioInput {
                    index: 1,
                    name: "Audio Interface".into()
                }
            ]
        );
    }
}
