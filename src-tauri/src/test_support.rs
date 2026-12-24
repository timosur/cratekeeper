//! Helpers shared by the tests.

use crate::tags::write_mp3_rating;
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
