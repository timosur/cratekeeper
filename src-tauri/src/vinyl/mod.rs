//! Add vinyl: record IDs in file names; a Discogs release becomes a draft, gets a snippet per track, and is finished as MP3s.

pub(crate) mod discogs;
pub(crate) mod drafts;
pub(crate) mod finish;
pub(crate) mod recording;
pub(crate) mod records;
pub(crate) mod snippets;
pub(crate) mod stickers;
pub(crate) mod tools;

use std::path::{Path, PathBuf};
use walkdir::WalkDir;

/// `000123` from a file name starting with `[VINYL 000123-`.
pub(crate) fn vinyl_id_of(name: &str) -> Option<u32> {
    let rest = name.strip_prefix("[VINYL ")?;
    let digits = rest.get(..6)?;
    (digits.bytes().all(|b| b.is_ascii_digit()) && rest[6..].starts_with('-'))
        .then(|| digits.parse().ok())?
}

/// Title without a leading `[VINYL …]` prefix.
pub(crate) fn strip_vinyl_prefix(title: &str) -> &str {
    match title
        .strip_prefix("[VINYL ")
        .and_then(|rest| rest.find(']').map(|end| &rest[end + 1..]))
    {
        Some(rest) => rest.trim_start(),
        None => title,
    }
}

/// Every file in the library. Trashed tracks (`_BACKUP_ORGANIZE/_TRASH`)
/// and other top-level `_`/`.` folders are not part of the library.
pub(crate) fn library_files(root: &Path) -> impl Iterator<Item = PathBuf> {
    let in_library = |entry: &walkdir::DirEntry| {
        entry.depth() != 1 || !entry.file_name().to_string_lossy().starts_with(['_', '.'])
    };
    WalkDir::new(root)
        .into_iter()
        .filter_entry(in_library)
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
}

/// Every vinyl file in the library with its record ID.
pub(crate) fn library_vinyl_files(root: &Path) -> Vec<(u32, PathBuf)> {
    library_files(root)
        .filter_map(|path| Some((vinyl_id_of(&path.file_name()?.to_string_lossy())?, path)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vinyl_prefix_is_recognised_and_stripped() {
        assert_eq!(vinyl_id_of("[VINYL 000123-A1] X - Y.mp3"), Some(123));
        assert_eq!(vinyl_id_of("[VINYL 12345-A1] X.mp3"), None);
        assert_eq!(vinyl_id_of("Raven.mp3"), None);
        assert_eq!(strip_vinyl_prefix("[VINYL 000123-A1] Raven"), "Raven");
        assert_eq!(
            strip_vinyl_prefix("Raven (Original Mix)"),
            "Raven (Original Mix)"
        );
    }
}
