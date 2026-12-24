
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
    use crate::vinyl::recording::{parse_audio_inputs, AudioInput};

}
