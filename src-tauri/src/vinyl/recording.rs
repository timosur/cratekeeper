//! Recording snippet audio from an input.

use crate::vinyl::drafts::{draft_dir, millis};
use crate::vinyl::tools::tool;
use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::{fs, thread};
use tauri::Emitter;

static RECORDING: Mutex<Option<(Child, PathBuf)>> = Mutex::new(None);

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct AudioInput {
    pub(crate) index: u32,
    pub(crate) name: String,
}

pub(crate) fn parse_audio_inputs(log: &str) -> Vec<AudioInput> {
    let mut inputs = Vec::new();
    let mut in_audio = false;
    for line in log.lines() {
        if line.contains("AVFoundation audio devices") {
            in_audio = true;
        } else if line.contains("AVFoundation video devices") {
            in_audio = false;
        } else if in_audio {
            // "[AVFoundation indev @ 0x…] [0] MacBook Pro Microphone"
            let Some((index, name)) = line
                .split("] [")
                .nth(1)
                .and_then(|rest| rest.split_once("] "))
            else {
                continue;
            };
            if let Ok(index) = index.parse() {
                inputs.push(AudioInput {
                    index,
                    name: name.trim().to_string(),
                });
            }
        }
    }
    inputs
}

#[tauri::command(async)]
pub(crate) fn vinyl_audio_inputs() -> Result<Vec<AudioInput>, String> {
    // Listing devices always "fails" because there is no input; the list is in the log.
    let output = Command::new(tool("ffmpeg")?)
        .args([
            "-hide_banner",
            "-f",
            "avfoundation",
            "-list_devices",
            "true",
            "-i",
            "",
        ])
        .output()
        .map_err(|e| format!("Could not run ffmpeg: {e}"))?;
    Ok(parse_audio_inputs(&String::from_utf8_lossy(&output.stderr)))
}

#[tauri::command]
pub(crate) fn vinyl_record_start(
    app: tauri::AppHandle,
    root: String,
    id: String,
    input: u32,
) -> Result<(), String> {
    let mut recording = RECORDING.lock().map_err(|e| e.to_string())?;
    if recording.is_some() {
        return Err("Already recording.".to_string());
    }
    let dir = draft_dir(Path::new(&root), &id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("source-{}.wav", millis()));
    let mut child = Command::new(tool("ffmpeg")?)
        .args([
            "-hide_banner",
            "-nostats",
            "-f",
            "avfoundation",
            "-i",
            &format!(":{input}"),
        ])
        // Peak level of every few frames goes to the log, which feeds the level meter.
        .args([
            "-af",
            "astats=metadata=1:reset=4,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level",
            "-y",
        ])
        .arg(&path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start recording: {e}"))?;
    if let Some(stderr) = child.stderr.take() {
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(Ok(db)) = line
                    .split("Peak_level=")
                    .nth(1)
                    .map(|v| v.trim().parse::<f64>())
                {
                    let _ = app.emit(
                        "vinyl-record-level",
                        if db.is_finite() { db } else { -100.0 },
                    );
                }
            }
        });
    }
    *recording = Some((child, path));
    Ok(())
}

#[tauri::command(async)]
pub(crate) fn vinyl_record_stop() -> Result<String, String> {
    let (mut child, path) = RECORDING
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("Not recording.")?;
    // "q" lets ffmpeg finish the WAV header; killing it would leave a broken file.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"q");
    }
    let _ = child.wait();
    let recorded = fs::metadata(&path).map(|m| m.len() > 4096).unwrap_or(false);
    if recorded {
        Ok(path.to_string_lossy().to_string())
    } else {
        let _ = fs::remove_file(&path);
        Err("Nothing was recorded. Allow microphone access for Cratekeeper in System Settings → Privacy & Security → Microphone, and check the input.".to_string())
    }
}
