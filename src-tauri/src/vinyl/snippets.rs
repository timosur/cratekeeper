
use crate::vinyl::discogs::text;
use crate::vinyl::drafts::{
    draft_dir, file_in_draft, load_draft, millis, save_draft, Draft, Video,
};
use crate::vinyl::tools::{last_error_line, tool};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Cuts start–end (no end: up to the end of the audio) of a file in the draft folder into the track's snippet and returns the updated draft.
#[tauri::command(async)]
pub(crate) fn vinyl_cut(
    root: String,
    id: String,
    track: usize,
    source: String,
    start: f64,
    end: Option<f64>,
) -> Result<Draft, String> {
    let bad_end = end.is_some_and(|end| !end.is_finite() || end <= start);
    if !start.is_finite() || start < 0.0 || bad_end {
        return Err("Select a part of the audio first.".to_string());
    }
    let root = PathBuf::from(root);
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
    let mut draft = load_draft(&root, &id)?;
    let name = format!("snippet-{stamp}.mp3");
    fs::rename(&target, dir.join(&name)).map_err(|e| format!("Could not save the snippet: {e}"))?;
    draft
        .tracks
        .get_mut(track)
        .ok_or("That track is no longer in the draft.")?
        .snippet = Some(name);
    save_draft(&root, &draft)?;
    Ok(draft)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;
    use crate::vinyl::drafts::DraftTrack;
    use crate::vinyl::recording::{parse_audio_inputs, AudioInput};
    use crate::vinyl::tools::find_tool;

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

        let error = vinyl_cut(
            root.to_string_lossy().to_string(),
            "000001".into(),
            0,
            source.to_string_lossy().to_string(),
            0.0,
            None,
        )
        .unwrap_err();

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

}
