//! Recording snippet audio from an input of the Mac. One at a time, started by the window or a phone.

#[cfg(test)]
use crate::moves::wait_for_lock;
use crate::vinyl::drafts::{existing_draft_dir, load_draft, lock_drafts, millis};
use crate::vinyl::tools::tool;
use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use std::{fs, thread};
use tauri::Emitter;

struct Recording {
    number: u64,
    root: PathBuf,
    id: String,
    track: usize,
    /// The track as it was named at the start, so a changed tracklist doesn't hand it another one's audio.
    position: String,
    title: String,
    /// Seconds after which `ffmpeg` ends by itself; only a phone's recording has one.
    limit: Option<u32>,
    started: Instant,
    child: Child,
    path: PathBuf,
    /// The last peak level in dB, as the bits of an `f64`.
    level: Arc<AtomicU64>,
}

/// At most one runs. One that has ended by itself stays until it is stopped.
static RECORDINGS: Mutex<Vec<Recording>> = Mutex::new(Vec::new());

fn recordings() -> MutexGuard<'static, Vec<Recording>> {
    // Every change is a single push or remove, so a lock left by a panic is still good.
    RECORDINGS.lock().unwrap_or_else(PoisonError::into_inner)
}

fn running(recording: &mut Recording) -> bool {
    matches!(recording.child.try_wait(), Ok(None))
}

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

fn input_args(input: u32) -> Vec<String> {
    // Tests record a generated tone, so that none ever opens a real input.
    let args: &[&str] = if cfg!(test) {
        &["-re", "-f", "lavfi", "-i", "sine=frequency=440"]
    } else {
        &["-f", "avfoundation", "-i"]
    };
    let mut args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    if !cfg!(test) {
        args.push(format!(":{input}"));
    }
    args
}

/// Starts recording for a track of a draft and gives the recording's number.
pub(crate) fn start(
    root: &Path,
    id: &str,
    track: usize,
    input: u32,
    limit: Option<u32>,
    on_level: impl Fn(f64) + Send + 'static,
) -> Result<u64, String> {
    // Held so that the draft can't be deleted or finished in between.
    let _drafts = lock_drafts();
    let mut all = recordings();
    if all.iter_mut().any(running) {
        return Err("Already recording.".to_string());
    }
    let dir = existing_draft_dir(root, id)?;
    let named = load_draft(root, id)?.tracks.into_iter().nth(track);
    let named = named.ok_or("That track is no longer in the draft.")?;
    let number = millis() as u64;
    let path = dir.join(format!("source-{number}.wav"));
    let mut child = Command::new(tool("ffmpeg")?)
        .args(["-hide_banner", "-nostats"])
        .args(input_args(input))
        // Peak level of every few frames goes to the log, which feeds the level meter.
        .args([
            "-af",
            "astats=metadata=1:reset=4,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level",
            "-y",
        ])
        .args(
            limit
                .map(|seconds| ["-t".to_string(), seconds.to_string()])
                .into_iter()
                .flatten(),
        )
        .arg(&path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start recording: {e}"))?;
    let level = Arc::new(AtomicU64::new((-100.0_f64).to_bits()));
    if let Some(stderr) = child.stderr.take() {
        let level = level.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(Ok(db)) = line
                    .split("Peak_level=")
                    .nth(1)
                    .map(|v| v.trim().parse::<f64>())
                {
                    let db = if db.is_finite() { db } else { -100.0 };
                    level.store(db.to_bits(), Ordering::Relaxed);
                    on_level(db);
                }
            }
        });
    }
    all.push(Recording {
        number,
        root: root.to_path_buf(),
        id: id.to_string(),
        track,
        position: named.position,
        title: named.title,
        limit,
        started: Instant::now(),
        child,
        path,
        level,
    });
    Ok(number)
}

/// A phone's recording as its page shows it.
#[derive(Serialize)]
pub(crate) struct RecordingState {
    recording: u64,
    root: String,
    id: String,
    track: usize,
    position: String,
    title: String,
    seconds: f64,
    level: f64,
    /// False once it has ended by itself; "Stop" still gives its audio.
    running: bool,
}

/// What phones have started and not stopped yet.
pub(crate) fn phone_recordings() -> Vec<RecordingState> {
    recordings()
        .iter_mut()
        .filter_map(|recording| {
            let limit = f64::from(recording.limit?);
            let running = running(recording);
            Some(RecordingState {
                recording: recording.number,
                root: recording.root.to_string_lossy().into_owned(),
                id: recording.id.clone(),
                track: recording.track,
                position: recording.position.clone(),
                title: recording.title.clone(),
                // One that has ended reached the limit, unless `ffmpeg` failed.
                seconds: if running {
                    recording.started.elapsed().as_secs_f64().min(limit)
                } else {
                    recording.started.elapsed().as_secs_f64().min(limit).floor()
                },
                level: f64::from_bits(recording.level.load(Ordering::Relaxed)),
                running,
            })
        })
        .collect()
}

/// Finishing or deleting a draft would take along the audio that is being recorded for it. With
/// `ended_too` (Finish), also one that ended by itself, at its limit or because `ffmpeg` stopped
/// early, and wasn't stopped yet: its audio would not become the snippet. Delete keeps it in the trash.
pub(crate) fn refuse_while_recording(root: &Path, id: &str, ended_too: bool) -> Result<(), String> {
    let mut all = recordings();
    let mut here = all
        .iter_mut()
        .filter(|recording| recording.root == root && recording.id == id);
    match here.find_map(|recording| (ended_too || running(recording)).then(|| running(recording))) {
        Some(true) => Err("A recording for this draft is running. Stop it first.".to_string()),
        Some(false) => Err(
            "A recording for this draft has ended and is not saved yet. Stop it first.".to_string(),
        ),
        None => Ok(()),
    }
}

/// For a draft that is gone: what had ended for it can't be saved any more.
pub(crate) fn forget_recordings(root: &Path, id: &str) {
    recordings().retain(|recording| recording.root != root || recording.id != id);
}

/// Ends what phones record outside `roots`; the audio stays in its draft's folder.
pub(crate) fn end_phone_recordings_outside(roots: &[PathBuf]) {
    let outside: Vec<Recording> = {
        let mut all = recordings();
        let (inside, outside) = std::mem::take(&mut *all)
            .into_iter()
            .partition(|r| r.limit.is_none() || roots.contains(&r.root));
        *all = inside;
        outside
    };
    for mut recording in outside {
        end(&mut recording.child);
    }
}

/// Ends `ffmpeg`, which may have ended already.
fn end(child: &mut Child) {
    // "q" lets ffmpeg finish the WAV header; killing it would leave a broken file.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"q");
    }
    let asked = Instant::now();
    while matches!(child.try_wait(), Ok(None)) {
        if asked.elapsed() > Duration::from_secs(5) {
            let _ = child.kill();
            let _ = child.wait();
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

/// For when the app quits: `ffmpeg` would go on recording without it.
pub(crate) fn stop_all() {
    let all = std::mem::take(&mut *recordings());
    for mut recording in all {
        end(&mut recording.child);
    }
}

/// Stops the recording with this number and gives its file; a phone can only stop a phone's.
pub(crate) fn stop(number: u64, from_phone: bool) -> Result<PathBuf, String> {
    let mut recording = {
        let mut all = recordings();
        let at = all
            .iter()
            .position(|r| r.number == number && (!from_phone || r.limit.is_some()))
            .ok_or("Not recording.")?;
        all.remove(at)
    };
    end(&mut recording.child);
    let path = recording.path;
    if fs::metadata(&path).map(|m| m.len() > 4096).unwrap_or(false) {
        Ok(path)
    } else {
        let _ = fs::remove_file(&path);
        Err("Nothing was recorded. Allow microphone access for Cratekeeper in System Settings → Privacy & Security → Microphone, and check the input.".to_string())
    }
}

// async: waits for the drafts lock.
#[tauri::command(async)]
pub(crate) fn vinyl_record_start(
    app: tauri::AppHandle,
    root: String,
    id: String,
    track: usize,
    input: u32,
) -> Result<u64, String> {
    start(Path::new(&root), &id, track, input, None, move |db| {
        let _ = app.emit("vinyl-record-level", db);
    })
}

#[tauri::command(async)]
pub(crate) fn vinyl_record_stop(recording: u64) -> Result<String, String> {
    stop(recording, false).map(|path| path.to_string_lossy().into_owned())
}

/// Recordings are of the whole process, so tests that make one take turns. None is left running.
#[cfg(test)]
pub(crate) fn test_recording() -> impl Drop {
    struct One(#[allow(dead_code)] MutexGuard<'static, ()>);
    impl Drop for One {
        fn drop(&mut self) {
            stop_all();
        }
    }
    static TESTS: Mutex<()> = Mutex::new(());
    One(wait_for_lock(&TESTS))
}

/// Waits until every recording holds `bytes` of audio (about 88,000 a second), or has ended if none
/// are given. A fixed pause is not enough on a busy machine, where `ffmpeg` can start late.
#[cfg(test)]
pub(crate) fn wait_for_audio(bytes: Option<u64>) {
    let asked = Instant::now();
    loop {
        let there = recordings().iter_mut().all(|recording| match bytes {
            Some(bytes) => fs::metadata(&recording.path).is_ok_and(|file| file.len() >= bytes),
            None => !running(recording),
        });
        if there {
            return;
        }
        assert!(asked.elapsed() < Duration::from_secs(60), "no audio came");
        thread::sleep(Duration::from_millis(20));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;
    use crate::vinyl::drafts::{draft_dir, save_draft, Draft, DraftTrack};
    use crate::vinyl::tools::find_tool;

    #[test]
    fn quitting_ends_ffmpeg_and_leaves_the_draft_s_snippets() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        let root = temp_root("record-quit");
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
        fs::write(dir.join("snippet-1.mp3"), b"audio").unwrap();
        start(&root, "000001", 0, 0, Some(3600), |_| {}).unwrap();
        wait_for_audio(Some(40_000));
        let ffmpeg = recordings()[0].child.id().to_string();
        let source = recordings()[0].path.clone();

        stop_all();

        let alive = Command::new("kill").args(["-0", &ffmpeg]).output().unwrap();
        assert!(!alive.status.success(), "ffmpeg still runs");
        assert_eq!(load_draft(&root, "000001").unwrap(), draft);
        assert_eq!(fs::read(dir.join("snippet-1.mp3")).unwrap(), b"audio");
        // A finished header, so the take can still be played.
        assert!(crate::waveform::overview(&source).unwrap().seconds > 0.0);
        fs::remove_dir_all(root).unwrap();
    }
}
