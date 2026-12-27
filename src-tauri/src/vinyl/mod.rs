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

/// ID, position and the rest of a name or title starting with `[000123-A1]`,
/// or with `[VINYL 000123-A1]` as earlier versions wrote it.
fn split_vinyl_prefix(name: &str) -> Option<(&str, &str, &str)> {
    let rest = name.strip_prefix('[')?;
    let rest = rest.strip_prefix("VINYL ").unwrap_or(rest);
    let (id, rest) = rest.split_once('-')?;
    let (position, rest) = rest.split_once(']')?;
    (id.len() == 6 && id.bytes().all(|b| b.is_ascii_digit())).then_some((id, position, rest))
}

/// `123` from a file name starting with `[000123-A1]`.
pub(crate) fn vinyl_id_of(name: &str) -> Option<u32> {
    split_vinyl_prefix(name)?.0.parse().ok()
}

/// `A1` from a file name starting with `[000123-A1]`.
pub(crate) fn vinyl_position_of(name: &str) -> &str {
    split_vinyl_prefix(name).map_or("", |(_, position, _)| position)
}

/// Title without a leading `[000123-A1]`.
pub(crate) fn strip_vinyl_prefix(title: &str) -> &str {
    split_vinyl_prefix(title).map_or(title, |(_, _, rest)| rest.trim_start())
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
        for prefix in ["[000123-A1]", "[VINYL 000123-A1]"] {
            let name = format!("{prefix} X - Y.mp3");
            assert_eq!(vinyl_id_of(&name), Some(123));
            assert_eq!(vinyl_position_of(&name), "A1");
            assert_eq!(strip_vinyl_prefix(&format!("{prefix} Raven")), "Raven");
        }
        for other in [
            "[12345-A1] X.mp3",
            "[Live-2019] X.mp3",
            "[000123] X.mp3",
            "Raven.mp3",
        ] {
            assert_eq!(vinyl_id_of(other), None);
            assert_eq!(strip_vinyl_prefix(other), other);
        }
        assert_eq!(
            strip_vinyl_prefix("Raven (Original Mix)"),
            "Raven (Original Mix)"
        );
    }
}
