//! Helpers shared by the tests.

use crate::moves::lock_files;
use crate::tags::write_mp3_rating;
use lofty::config::WriteOptions;
use lofty::prelude::{Accessor, TagExt};
use lofty::tag::{Tag, TagType};
use std::fs;
use std::path::{Path, PathBuf};

pub(crate) fn temp_library(name: &str, files: &[&str]) -> PathBuf {
    let root = std::env::temp_dir().join(format!("cratekeeper-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    for file in files {
        write_mp3(&root.join(file), 0);
    }
    root
}

pub(crate) fn write_mp3(path: &Path, stars: u8) {
    let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
    frame.resize(417, 0);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, frame.repeat(200)).unwrap();
    write_mp3_rating(path, stars).unwrap();
}

/// A 128 kbit/s MP3 that plays for `seconds`.
pub(crate) fn write_tagged_mp3(path: &Path, artist: &str, title: &str, seconds: usize) {
    let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
    frame.resize(417, 0);
    let mut audio = frame.repeat(seconds * 16_000 / frame.len() + 1);
    audio.truncate(seconds * 16_000);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, audio).unwrap();
    write_tags(path, TagType::Id3v2, artist, title);
}

pub(crate) fn write_tags(path: &Path, kind: TagType, artist: &str, title: &str) {
    let mut tag = Tag::new(kind);
    tag.set_artist(artist.to_string());
    tag.set_title(title.to_string());
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

pub(crate) fn text(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

pub(crate) fn temp_root(name: &str) -> PathBuf {
    let root =
        std::env::temp_dir().join(format!("cratekeeper-vinyl-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("00 New")).unwrap();
    root
}

/// Runs `change` while the file lock is held, checks that it waits, then lets it finish.
pub(crate) fn run_after_lock<T: Send>(change: impl FnOnce() -> T + Send) -> T {
    std::thread::scope(|scope| {
        let held = lock_files();
        let running = scope.spawn(change);
        std::thread::sleep(std::time::Duration::from_millis(150));
        assert!(!running.is_finished(), "ran without waiting for the lock");
        drop(held);
        running.join().unwrap()
    })
}
