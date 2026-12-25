//! Copies a chosen part of a library, with its playlists, to an SD card.
//! Everything it writes or removes is below `<card>/Cratekeeper/<Library>/`; library files are
//! only read.

use crate::backup::{copy_to_partial, files_below, TIME_TOLERANCE};
use crate::library::Library;
use crate::playlists::{self, invalid_track};
use crate::tags::track_info_from_path;
use crate::vinyl::library_files;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, ErrorKind};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::Emitter;
use walkdir::WalkDir;

const PART: &str = ".cratekeeper-part";

#[derive(Deserialize)]
pub(crate) struct CardRequest {
    library: Library,
    root: String,
    /// The folder picked on the card.
    card: String,
    /// `Genre` or `Genre/Year`.
    genres: Vec<String>,
    /// Names of the picked playlists.
    playlists: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct PlaylistFile {
    name: String,
    /// The lines of the `.m3u` file.
    lines: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Plan {
    /// Paths below the library folder on the card, with `/`.
    copy: Vec<String>,
    copy_bytes: u64,
    remove: Vec<String>,
    /// `None` when `df` could not be read; the sync is still allowed.
    free_bytes: Option<u64>,
    playlists: Vec<PlaylistFile>,
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub(crate) struct CardResult {
    copied: usize,
    removed: usize,
    /// "path: reason" of each file that could not be synced.
    failed: Vec<String>,
}

fn card_folder(card: &Path, library: Library) -> PathBuf {
    let name = match library {
        Library::Electronic => "Electronic",
        Library::Commercial => "Commercial",
    };
    card.join("Cratekeeper").join(name)
}

/// The card folder must exist and be on another disk than the library.
fn check_card(root: &Path, card: &Path) -> Result<(), String> {
    let missing = || {
        format!(
            "{} is not connected. Insert the SD card and try again.",
            card.display()
        )
    };
    let card_disk = fs::metadata(card)
        .ok()
        .filter(fs::Metadata::is_dir)
        .ok_or_else(missing)?
        .dev();
    let root_disk = fs::metadata(root)
        .map_err(|e| format!("Library folder not readable: {e}"))?
        .dev();
    if card_disk == root_disk {
        return Err(format!(
            "Pick a folder on the SD card. {} is on the same disk as the library.",
            card.display()
        ));
    }
    Ok(())
}

/// The "Available" column of the last line of `df -k`. The mount point comes last and may hold
/// spaces, so the columns before it are the only ones read.
fn parse_free_bytes(df: &str) -> Option<u64> {
    let kilobytes: u64 = df
        .lines()
        .rfind(|line| !line.trim().is_empty())?
        .split_whitespace()
        .nth(3)?
        .parse()
        .ok()?;
    kilobytes.checked_mul(1024)
}

fn free_bytes(card: &Path) -> Option<u64> {
    // Absolute, so a name starting with `-` is not taken for an option.
    let output = Command::new("/bin/df")
        .arg("-k")
        .arg(card.canonicalize().ok()?)
        .output()
        .ok()?;
    parse_free_bytes(&String::from_utf8_lossy(&output.stdout))
}

fn slashed(path: &Path) -> String {
    let parts: Vec<_> = path.iter().map(|part| part.to_string_lossy()).collect();
    parts.join("/")
}

/// A name that is one plain file name on the card.
fn plain_name(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', '\0'])
}

/// A playlist entry the library still has, below a genre folder or in incoming.
fn usable_entry(root: &Path, track: &str) -> bool {
    !invalid_track(track)
        && !track.starts_with(['_', '.'])
        && track.to_lowercase().ends_with(".mp3")
        && root.join(track).is_file()
}

/// Tag text goes on one line of the `.m3u`.
fn one_line(text: &str) -> String {
    text.replace(['\r', '\n'], " ")
}

fn m3u_lines(root: &Path, tracks: &[String]) -> Vec<String> {
    let mut lines = vec!["#EXTM3U".to_string()];
    for track in tracks.iter().filter(|track| usable_entry(root, track)) {
        let info = track_info_from_path(&root.join(track));
        let seconds = info.duration_seconds.map_or(-1, |s| s.round() as i64);
        let title = info.title.unwrap_or_else(|| info.file_name.clone());
        let label = match info.artist {
            Some(artist) => format!("{artist} - {title}"),
            None => title,
        };
        lines.push(format!("#EXTINF:{seconds},{}", one_line(&label)));
        lines.push(format!("../{track}"));
    }
    lines
}

fn m3u_path(name: &str) -> String {
    format!("Playlists/{name}.m3u")
}

fn unchanged(source: &fs::Metadata, target: &Path) -> bool {
    let Ok(target) = fs::metadata(target) else {
        return false;
    };
    let (Ok(source_time), Ok(target_time)) = (source.modified(), target.modified()) else {
        return false;
    };
    // Cards store times in steps of 2 seconds, rounded either way.
    let apart = source_time
        .duration_since(target_time)
        .or_else(|e| Ok::<_, ()>(e.duration()))
        .unwrap_or_default();
    source.len() == target.len() && apart <= TIME_TOLERANCE
}

fn make_plan(request: &CardRequest) -> Result<Plan, String> {
    let root = Path::new(&request.root);
    let card_dir = card_folder(Path::new(&request.card), request.library);
    let stored = if request.playlists.is_empty() {
        playlists::Playlists::default()
    } else {
        playlists::read(root)?
    };
    let picked: Vec<_> = stored
        .playlists
        .iter()
        .filter(|list| request.playlists.contains(&list.name) && plain_name(&list.name))
        .collect();

    let mut wanted = BTreeSet::new();
    let in_genre = |rel: &str| {
        request.genres.iter().any(|g| {
            rel.strip_prefix(g.as_str())
                .is_some_and(|r| r.starts_with('/'))
        })
    };
    for path in library_files(root) {
        let is_mp3 = path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3"));
        let rel = path.strip_prefix(root).map(slashed);
        if let (true, Ok(rel)) = (is_mp3, rel) {
            if in_genre(&rel) {
                wanted.insert(rel);
            }
        }
    }
    let mut lists = Vec::new();
    for list in picked {
        wanted.extend(
            list.tracks
                .iter()
                .filter(|t| usable_entry(root, t))
                .cloned(),
        );
        wanted.insert(m3u_path(&list.name));
        lists.push(PlaylistFile {
            name: list.name.clone(),
            lines: m3u_lines(root, &list.tracks),
        });
    }

    let mut copy = Vec::new();
    let mut copy_bytes = 0;
    for rel in wanted.iter().filter(|rel| !rel.ends_with(".m3u")) {
        if let Ok(source) = fs::metadata(root.join(rel)) {
            if !unchanged(&source, &card_dir.join(rel)) {
                copy_bytes += source.len();
                copy.push(rel.clone());
            }
        }
    }
    let on_card = if card_dir.is_dir() {
        files_below(&card_dir)?
    } else {
        Vec::new()
    };
    let remove = on_card
        .iter()
        .map(|path| slashed(path))
        .filter(|rel| !wanted.contains(rel))
        .collect();
    Ok(Plan {
        copy,
        copy_bytes,
        remove,
        free_bytes: free_bytes(Path::new(&request.card)),
        playlists: lists,
    })
}

#[tauri::command(async)]
pub(crate) fn card_plan(request: CardRequest) -> Result<Plan, String> {
    check_card(Path::new(&request.root), Path::new(&request.card))?;
    make_plan(&request)
}

/// Removes `rel` below `card_dir`, and nothing that resolves outside it.
fn remove_inside(card_dir: &Path, rel: &str) -> io::Result<()> {
    let path = card_dir.join(rel);
    let outside = || io::Error::new(ErrorKind::PermissionDenied, "outside the card folder");
    let parent = path.parent().ok_or_else(outside)?.canonicalize()?;
    if !parent.starts_with(card_dir.canonicalize()?) {
        return Err(outside());
    }
    fs::remove_file(path)
}

fn write_whole(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let partial = PathBuf::from(format!("{}{PART}", target.display()));
    fs::write(&partial, bytes)?;
    fs::rename(partial, target)
}

fn copy_whole(source: &Path, target: &Path) -> io::Result<()> {
    let partial = PathBuf::from(format!("{}{PART}", target.display()));
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    copy_to_partial(source, &partial)
        .and_then(|()| fs::rename(&partial, target))
        .inspect_err(|_| {
            let _ = fs::remove_file(&partial);
        })
}

fn sync(
    request: &CardRequest,
    progress: impl Fn(&str, usize, usize),
) -> Result<CardResult, String> {
    let (root, card) = (Path::new(&request.root), Path::new(&request.card));
    let card_dir = card_folder(card, request.library);
    let plan = make_plan(request)?;
    let mut result = CardResult::default();
    let total = plan.copy.len();
    let pulled = |done: usize| {
        format!("The SD card is no longer connected. Synced {done} of {total} tracks.")
    };
    let failure = |rel: &str, e: io::Error| format!("{rel}: {e}");

    for (index, rel) in plan.remove.iter().enumerate() {
        progress("Removing", index + 1, plan.remove.len());
        if !card.is_dir() {
            return Err(pulled(result.copied));
        }
        match remove_inside(&card_dir, rel) {
            Ok(()) => result.removed += 1,
            Err(e) => result.failed.push(failure(rel, e)),
        }
    }
    for (index, rel) in plan.copy.iter().enumerate() {
        progress("Copying", index + 1, total);
        // Checked first: creating the folders would put back a mount point that is gone.
        if !card.is_dir() {
            return Err(pulled(result.copied));
        }
        match copy_whole(&root.join(rel), &card_dir.join(rel)) {
            Ok(()) => result.copied += 1,
            Err(_) if !card.is_dir() => return Err(pulled(result.copied)),
            Err(e) => result.failed.push(failure(rel, e)),
        }
    }
    for list in &plan.playlists {
        let rel = m3u_path(&list.name);
        let target = card_dir.join(&rel);
        let text = format!("{}\n", list.lines.join("\n"));
        if fs::read(&target).is_ok_and(|old| old == text.as_bytes()) {
            continue;
        }
        let written = target
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| write_whole(&target, text.as_bytes()));
        if let Err(e) = written {
            result.failed.push(failure(&rel, e));
        }
    }
    // remove_dir only takes empty folders.
    for dir in WalkDir::new(&card_dir)
        .min_depth(1)
        .contents_first(true)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_dir())
    {
        let _ = fs::remove_dir(dir.path());
    }
    Ok(result)
}

// async: copies tracks to a card, so it must not block the window.
#[tauri::command(async)]
pub(crate) fn card_sync(app: tauri::AppHandle, request: CardRequest) -> Result<CardResult, String> {
    check_card(Path::new(&request.root), Path::new(&request.card))?;
    sync(&request, |step, done, total| {
        let _ = app.emit("card-progress", format!("{step} {done}/{total}"));
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::playlists::{playlists_save, Playlist};
    use crate::test_support::{temp_library, text, write_mp3};
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, SystemTime};

    // Recorded with `/bin/df -k` on 64 MB disk images made by `hdiutil create -fs`.
    const DF_FAT32: &str = "Filesystem   1024-blocks Used Available Capacity iused ifree %iused  Mounted on\n/dev/disk6s1       64511    1     64510     1%       0     0     -   /private/tmp/ckdf/mnt-fat\n";
    const DF_EXFAT: &str = "Filesystem   1024-blocks Used Available Capacity iused ifree %iused  Mounted on\n/dev/disk6s1       65408   20     65388     1%       1     0  100%   /private/tmp/ckdf/mnt-exfat\n";

    #[test]
    fn free_space_is_read_from_fat32_and_exfat_df_output() {
        assert_eq!(parse_free_bytes(DF_FAT32), Some(64_510 * 1024));
        assert_eq!(parse_free_bytes(DF_EXFAT), Some(65_388 * 1024));
        let spaced = DF_EXFAT.replace("mnt-exfat", "MP3 PLAYER");
        assert_eq!(parse_free_bytes(&spaced), Some(65_388 * 1024));
    }

    #[test]
    fn free_space_is_unknown_when_df_output_is_unreadable() {
        assert_eq!(parse_free_bytes(""), None);
        assert_eq!(parse_free_bytes("df: no such file"), None);
        assert_eq!(parse_free_bytes("Filesystem 1 2 many 4"), None);
    }

    /// A library and an empty card folder, both in the temp folder.
    fn setup(name: &str, files: &[&str]) -> (PathBuf, PathBuf) {
        let root = temp_library(&format!("card-{name}"), files);
        let card = temp_library(&format!("card-{name}-sd"), &[]);
        fs::create_dir_all(&card).unwrap();
        (root, card)
    }

    fn request(
        library: Library,
        (root, card): &(PathBuf, PathBuf),
        genres: &[&str],
        lists: &[&str],
    ) -> CardRequest {
        CardRequest {
            library,
            root: text(root),
            card: text(card),
            genres: genres.iter().map(ToString::to_string).collect(),
            playlists: lists.iter().map(ToString::to_string).collect(),
        }
    }

    fn quiet(_: &str, _: usize, _: usize) {}

    fn playlist(root: &Path, name: &str, tracks: &[&str]) {
        let list = Playlist {
            name: name.to_string(),
            tracks: tracks.iter().map(ToString::to_string).collect(),
        };
        playlists_save(text(root), 0, vec![list]).unwrap();
    }

    #[test]
    fn electronic_track_goes_to_its_own_folder_layout_on_the_card() {
        let dirs = setup("electronic", &["Techno/2024/a.mp3", "House/2021/b.mp3"]);
        let request = request(Library::Electronic, &dirs, &["Techno"], &[]);
        let plan = make_plan(&request).unwrap();
        assert_eq!(plan.copy, ["Techno/2024/a.mp3"]);
        assert!(plan.copy_bytes > 0 && plan.free_bytes.is_some());
        sync(&request, quiet).unwrap();
        assert!(dirs
            .1
            .join("Cratekeeper/Electronic/Techno/2024/a.mp3")
            .is_file());
        assert!(!dirs.1.join("Cratekeeper/Electronic/House").exists());
    }

    #[test]
    fn a_year_can_be_picked_alone_and_commercial_has_no_years() {
        let dirs = setup("years", &["Techno/2023/a.mp3", "Techno/2024/b.mp3"]);
        let plan = make_plan(&request(Library::Electronic, &dirs, &["Techno/2024"], &[])).unwrap();
        assert_eq!(plan.copy, ["Techno/2024/b.mp3"]);
        let dirs = setup("commercial", &["Pop/y.mp3", "Rock/z.mp3"]);
        let request = request(Library::Commercial, &dirs, &["Pop"], &[]);
        sync(&request, quiet).unwrap();
        assert!(dirs.1.join("Cratekeeper/Commercial/Pop/y.mp3").is_file());
        assert!(!dirs.1.join("Cratekeeper/Commercial/Rock").exists());
    }

    #[test]
    fn sets_go_to_the_card_by_year_or_whole_and_unpicking_removes_them_from_the_card_only() {
        let sets = [
            "01 Sets/2023/a.mp3",
            "01 Sets/2024/b.mp3",
            "01 Sets/new.mp3",
        ];
        let dirs = setup("sets", &sets);
        let copied = |genres: &[&str]| {
            make_plan(&request(Library::Electronic, &dirs, genres, &[]))
                .unwrap()
                .copy
        };
        assert_eq!(copied(&["01 Sets/2024"]), ["01 Sets/2024/b.mp3"]);
        assert_eq!(copied(&["01 Sets"]), sets);

        sync(
            &request(Library::Electronic, &dirs, &["01 Sets"], &[]),
            quiet,
        )
        .unwrap();
        sync(&request(Library::Electronic, &dirs, &[], &[]), quiet).unwrap();

        let (root, card) = &dirs;
        for set in sets {
            assert!(!card.join("Cratekeeper/Electronic").join(set).exists());
            assert!(root.join(set).is_file());
        }
    }

    #[test]
    fn a_playlist_track_is_copied_when_its_genre_is_not_picked() {
        let dirs = setup("playlist", &["House/2021/b.mp3", "Techno/2024/a.mp3"]);
        playlist(&dirs.0, "Car", &["House/2021/b.mp3", "Gone/2020/x.mp3"]);
        let request = request(Library::Electronic, &dirs, &["Techno"], &["Car"]);
        let plan = make_plan(&request).unwrap();
        assert_eq!(plan.copy, ["House/2021/b.mp3", "Techno/2024/a.mp3"]);
        sync(&request, quiet).unwrap();
        let m3u =
            fs::read_to_string(dirs.1.join("Cratekeeper/Electronic/Playlists/Car.m3u")).unwrap();
        assert!(m3u.starts_with("#EXTM3U\n#EXTINF:"));
        assert!(m3u.ends_with("\n../House/2021/b.mp3\n"));
        assert!(!m3u.contains("Gone"));
    }

    #[test]
    fn unchanged_files_are_neither_copied_nor_removed_on_a_second_sync() {
        let dirs = setup("second", &["Techno/2024/a.mp3"]);
        playlist(&dirs.0, "Car", &["Techno/2024/a.mp3"]);
        let request = request(Library::Electronic, &dirs, &["Techno"], &["Car"]);
        let first = sync(&request, quiet).unwrap();
        assert_eq!((first.copied, first.removed), (1, 0));
        let plan = make_plan(&request).unwrap();
        assert_eq!((plan.copy.len(), plan.remove.len()), (0, 0));
        let m3u = dirs.1.join("Cratekeeper/Electronic/Playlists/Car.m3u");
        let written = fs::metadata(&m3u).unwrap().modified().unwrap();
        std::thread::sleep(Duration::from_millis(30));
        let second = sync(&request, quiet).unwrap();
        assert_eq!((second.copied, second.removed), (0, 0));
        assert_eq!(fs::metadata(&m3u).unwrap().modified().unwrap(), written);
    }

    #[test]
    fn a_card_file_one_second_off_counts_as_unchanged_and_five_seconds_off_does_not() {
        let dirs = setup("tolerance", &["Techno/2024/a.mp3"]);
        let request = request(Library::Electronic, &dirs, &["Techno"], &[]);
        sync(&request, quiet).unwrap();
        let on_card = dirs.1.join("Cratekeeper/Electronic/Techno/2024/a.mp3");
        let source = fs::metadata(dirs.0.join("Techno/2024/a.mp3"))
            .unwrap()
            .modified()
            .unwrap();
        let shift = |secs: u64, earlier: bool| {
            let time = if earlier {
                source - Duration::from_secs(secs)
            } else {
                source + Duration::from_secs(secs)
            };
            fs::File::options()
                .write(true)
                .open(&on_card)
                .unwrap()
                .set_modified(time)
                .unwrap();
        };
        shift(1, true);
        assert!(make_plan(&request).unwrap().copy.is_empty());
        shift(1, false);
        assert!(make_plan(&request).unwrap().copy.is_empty());
        shift(5, true);
        assert_eq!(make_plan(&request).unwrap().copy.len(), 1);
    }

    #[test]
    fn an_unpicked_genre_is_removed_from_the_card_and_kept_in_the_library() {
        let dirs = setup("unpick", &["Techno/2024/a.mp3", "House/2021/b.mp3"]);
        sync(
            &request(Library::Electronic, &dirs, &["Techno", "House"], &[]),
            quiet,
        )
        .unwrap();
        let request = request(Library::Electronic, &dirs, &["House"], &[]);
        assert_eq!(make_plan(&request).unwrap().remove, ["Techno/2024/a.mp3"]);
        let result = sync(&request, quiet).unwrap();
        assert_eq!(result.removed, 1);
        let card_dir = dirs.1.join("Cratekeeper/Electronic");
        assert!(!card_dir.join("Techno").exists(), "empty folders go too");
        assert!(card_dir.join("House/2021/b.mp3").is_file());
        assert!(dirs.0.join("Techno/2024/a.mp3").is_file());
    }

    #[test]
    fn files_outside_the_librarys_card_folder_are_never_listed_or_removed() {
        let dirs = setup("others", &["Techno/2024/a.mp3"]);
        let others = [
            "Podcasts/x.mp3",
            "Cratekeeper/Commercial/Pop/y.mp3",
            "Cratekeeper/notes.txt",
        ];
        for other in others {
            write_mp3(&dirs.1.join(other), 0);
        }
        let request = request(Library::Electronic, &dirs, &["Techno"], &[]);
        assert!(make_plan(&request).unwrap().remove.is_empty());
        sync(&request, quiet).unwrap();
        for other in others {
            assert!(dirs.1.join(other).is_file(), "{other}");
        }
    }

    #[test]
    fn leftover_part_files_are_removed_and_the_track_is_copied_whole() {
        let dirs = setup("part", &["Techno/2024/a.mp3"]);
        let card_dir = dirs.1.join("Cratekeeper/Electronic/Techno/2024");
        fs::create_dir_all(&card_dir).unwrap();
        fs::write(card_dir.join("a.mp3.cratekeeper-part"), "half").unwrap();
        let request = request(Library::Electronic, &dirs, &["Techno"], &[]);
        let plan = make_plan(&request).unwrap();
        assert_eq!(plan.remove, ["Techno/2024/a.mp3.cratekeeper-part"]);
        sync(&request, quiet).unwrap();
        assert!(!card_dir.join("a.mp3.cratekeeper-part").exists());
        let source = fs::read(dirs.0.join("Techno/2024/a.mp3")).unwrap();
        assert_eq!(fs::read(card_dir.join("a.mp3")).unwrap(), source);
    }

    #[test]
    fn an_unpicked_playlist_file_is_removed_from_the_card() {
        let dirs = setup("unpicklist", &["Techno/2024/a.mp3"]);
        playlist(&dirs.0, "Car", &["Techno/2024/a.mp3"]);
        sync(&request(Library::Electronic, &dirs, &[], &["Car"]), quiet).unwrap();
        let request = request(Library::Electronic, &dirs, &[], &[]);
        sync(&request, quiet).unwrap();
        assert!(!dirs
            .1
            .join("Cratekeeper/Electronic")
            .join("Playlists/Car.m3u")
            .exists());
    }

    #[test]
    fn library_files_are_byte_identical_after_a_sync() {
        let dirs = setup("readonly", &["Techno/2024/a.mp3"]);
        let before = fs::read(dirs.0.join("Techno/2024/a.mp3")).unwrap();
        let modified = fs::metadata(dirs.0.join("Techno/2024/a.mp3"))
            .unwrap()
            .modified()
            .unwrap();
        sync(
            &request(Library::Electronic, &dirs, &["Techno"], &[]),
            quiet,
        )
        .unwrap();
        let path = dirs.0.join("Techno/2024/a.mp3");
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), modified);
    }

    #[test]
    fn a_file_that_cannot_be_copied_is_reported_and_the_others_are_synced() {
        let dirs = setup("failing", &["Techno/2024/a.mp3", "House/2021/b.mp3"]);
        let locked = dirs.1.join("Cratekeeper/Electronic/Techno/2024");
        fs::create_dir_all(&locked).unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        let request = request(Library::Electronic, &dirs, &["Techno", "House"], &[]);
        let result = sync(&request, quiet).unwrap();
        // The empty folder may be gone by now.
        let _ = fs::set_permissions(&locked, fs::Permissions::from_mode(0o755));
        assert_eq!(result.copied, 1);
        assert_eq!(result.failed.len(), 1);
        assert!(
            result.failed[0].starts_with("Techno/2024/a.mp3: "),
            "{:?}",
            result.failed
        );
        assert!(dirs
            .1
            .join("Cratekeeper/Electronic/House/2021/b.mp3")
            .is_file());
        assert!(!locked.join("a.mp3.cratekeeper-part").exists());
    }

    #[test]
    fn a_card_that_vanishes_midway_ends_the_sync_with_the_count() {
        let dirs = setup("pulled", &["A/a.mp3", "B/b.mp3", "C/c.mp3"]);
        let request = request(Library::Electronic, &dirs, &["A", "B", "C"], &[]);
        let card = dirs.1.clone();
        let error = sync(&request, |step, done, _| {
            if step == "Copying" && done == 2 {
                fs::remove_dir_all(&card).unwrap();
            }
        })
        .unwrap_err();
        assert_eq!(
            error,
            "The SD card is no longer connected. Synced 1 of 3 tracks."
        );
        assert!(dirs.0.join("C/c.mp3").is_file());
        assert!(!dirs.1.exists(), "nothing put the card folder back");
    }

    #[test]
    fn a_path_resolving_outside_the_card_folder_is_never_removed() {
        let dirs = setup("outside", &[]);
        let card_dir = dirs.1.join("Cratekeeper/Electronic");
        fs::create_dir_all(&card_dir).unwrap();
        write_mp3(&dirs.1.join("victim.mp3"), 0);
        write_mp3(&dirs.0.join("keep.mp3"), 0);
        std::os::unix::fs::symlink(&dirs.0, card_dir.join("link")).unwrap();
        for rel in ["../../victim.mp3", "link/keep.mp3"] {
            assert!(remove_inside(&card_dir, rel).is_err(), "{rel}");
        }
        assert!(dirs.1.join("victim.mp3").is_file() && dirs.0.join("keep.mp3").is_file());
        write_mp3(&card_dir.join("own.mp3"), 0);
        remove_inside(&card_dir, "own.mp3").unwrap();
        assert!(!card_dir.join("own.mp3").exists());
    }

    #[test]
    fn a_name_the_card_rejects_is_reported_per_file() {
        let dirs = setup("badname", &["Techno/2024/ok.mp3"]);
        write_mp3(&dirs.0.join("Techno/2024/bad.mp3"), 0);
        // Stands in for a bad character: the card refuses to store this name as a file.
        fs::create_dir_all(dirs.1.join("Cratekeeper/Electronic/Techno/2024/bad.mp3")).unwrap();
        let request = request(Library::Electronic, &dirs, &["Techno"], &[]);
        let result = sync(&request, quiet).unwrap();
        assert_eq!(result.copied, 1);
        assert_eq!(result.failed.len(), 1);
        assert!(result.failed[0].starts_with("Techno/2024/bad.mp3: "));
    }

    #[test]
    fn a_card_that_is_not_connected_or_on_the_library_disk_is_refused() {
        let (root, card) = setup("refused", &["Techno/2024/a.mp3"]);
        let gone = card.join("MP3");
        assert_eq!(
            check_card(&root, &gone).unwrap_err(),
            format!(
                "{} is not connected. Insert the SD card and try again.",
                gone.display()
            )
        );
        assert_eq!(
            check_card(&root, &card).unwrap_err(),
            format!(
                "Pick a folder on the SD card. {} is on the same disk as the library.",
                card.display()
            )
        );
        assert!(!card.join("Cratekeeper").exists());
        let request = request(Library::Electronic, &(root, card.clone()), &["Techno"], &[]);
        assert!(card_plan(request).is_err());
        assert!(!card.join("Cratekeeper").exists());
    }

    #[test]
    fn set_modified_keeps_the_time_a_file_is_given() {
        let path = temp_library("card-time", &[]).join("t.txt");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "x").unwrap();
        let time = SystemTime::UNIX_EPOCH + Duration::from_secs(1_600_000_000);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(time)
            .unwrap();
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), time);
    }
}
