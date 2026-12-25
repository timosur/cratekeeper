use crate::export::db::{write_rekordbox_db, ExportDbResult};
use crate::export::{export_groups, FAVS_PLAYLIST};
use crate::library::{genre_year_tracks, Library};
use crate::tags::write_mp3_rating;
use crate::test_support::{temp_library, text, write_mp3};
use crate::vinyl::library_files;
use std::fs;
use std::path::{Path, PathBuf};

#[test]
fn rekordbox_db_export_files_tracks_and_reruns_cleanly() {
    let dir = std::env::temp_dir().join(format!("cratekeeper-db-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();

    // Minimal valid 16-bit mono PCM WAV with one second of silence.
    let write_wav = |year: &str| {
        let track = dir.join("House").join(year).join("track.wav");
        fs::create_dir_all(track.parent().unwrap()).unwrap();
        let data_len: u32 = 44_100 * 2;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + data_len).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(44_100u32.to_le_bytes());
        wav.extend((44_100u32 * 2).to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(data_len.to_le_bytes());
        wav.resize(wav.len() + data_len as usize, 0);
        fs::write(&track, wav).unwrap();
    };
    write_wav("2024");

    let genres = ["House".to_string()];
    let groups = || genre_year_tracks(Library::Electronic, &dir, &genres).unwrap();
    let backup = dir.join("backup");

    let first = write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    assert_eq!(first.refused, Vec::<String>::new());
    assert_eq!(
        (
            first.added_count,
            first.existing_count,
            first.playlist_count
        ),
        (1, 0, 1)
    );

    let second = write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    assert_eq!((second.added_count, second.existing_count), (0, 1));

    let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    let folder = writer
        .child_named(rbl_db::write::ROOT, "House")
        .unwrap()
        .unwrap();
    let playlist = writer.child_named(&folder, "2024").unwrap().unwrap();
    let members: i64 = writer
        .library()
        .connection()
        .query_row(
            "SELECT COUNT(*) FROM djmdSongPlaylist WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
            [&playlist],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(members, 1, "rerun must not add the track twice");
    drop(writer);

    // An older year exported on a later run must still come first.
    write_wav("2019");
    write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    let years: Vec<String> = writer
        .library()
        .connection()
        .prepare("SELECT Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
        .unwrap()
        .query_map([&folder], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(years, ["2019", "2024"]);

    // A Year folder gone from disk deletes its playlist; hand-made playlists stay.
    writer.create_playlist("Favorites", &folder).unwrap();
    drop(writer);
    fs::remove_dir_all(dir.join("House").join("2019")).unwrap();
    let third = write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    assert_eq!((third.deleted_count, third.removed_count), (1, 1));
    let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    assert!(writer.child_named(&folder, "2019").unwrap().is_none());
    assert!(writer.child_named(&folder, "2024").unwrap().is_some());
    assert!(writer.child_named(&folder, "Favorites").unwrap().is_some());
    assert!(
        writer
            .child_named(&folder, FAVS_PLAYLIST)
            .unwrap()
            .is_none(),
        "no favs yet"
    );

    // A 5-star track lands in Alltime Favs, at the top; dropping below 5 takes it out.
    let track = dir.join("House").join("2024").join("track.wav");
    let mut writer = writer;
    let id = writer.track_id_at(&track).unwrap().unwrap();
    writer.set_rating(&id, 5).unwrap();
    drop(writer);
    let fourth = write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    assert_eq!(fourth.favorite_count, 1);
    let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    let names = |writer: &rbl_db::write::Writer| -> Vec<String> {
        writer
            .library()
            .connection()
            .prepare("SELECT Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
            .unwrap()
            .query_map([&folder], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    assert_eq!(names(&writer), [FAVS_PLAYLIST, "2024", "Favorites"]);
    let favs = writer.child_named(&folder, FAVS_PLAYLIST).unwrap().unwrap();
    let fav_members = |writer: &rbl_db::write::Writer| -> i64 {
        writer
            .library()
            .connection()
            .query_row(
                "SELECT COUNT(*) FROM djmdSongPlaylist WHERE PlaylistID = ?1 AND rb_local_deleted = 0",
                [&favs],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(fav_members(&writer), 1);

    // Rerunning with the track still at 5 stars reuses the playlist and drops stray copies.
    writer.create_playlist(FAVS_PLAYLIST, &folder).unwrap();
    drop(writer);
    write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    assert_eq!(names(&writer), [FAVS_PLAYLIST, "2024", "Favorites"]);
    assert_eq!(fav_members(&writer), 1);

    writer.set_rating(&id, 3).unwrap();
    drop(writer);
    write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    assert_eq!(fav_members(&writer), 0);
    drop(writer);

    // A file moved to another Year keeps its row (cues, history) instead of becoming a second track.
    fs::create_dir_all(dir.join("House").join("2023")).unwrap();
    let moved = dir.join("House").join("2023").join("track.wav");
    fs::rename(&track, &moved).unwrap();
    let fifth = write_rekordbox_db(
        location.clone(),
        Library::Electronic,
        &dir,
        &genres,
        groups(),
    )
    .unwrap();
    assert_eq!(
        (
            fifth.relocated_count,
            fifth.removed_count,
            fifth.added_count
        ),
        (1, 0, 0)
    );
    let writer = rbl_db::write::Writer::open(location, &backup).unwrap();
    assert_eq!(writer.track_id_at(&moved).unwrap(), Some(id));

    fs::remove_dir_all(dir).unwrap();
}

/// Every playlist below the top-level folder with its tracks as (name, [(path, rating)]), in order.
fn playlists_in(
    location: &rbl_db::LibraryLocation,
    backup: &Path,
    folder: &str,
) -> Vec<(String, Vec<(String, i64)>)> {
    let writer = rbl_db::write::Writer::open(location.clone(), backup).unwrap();
    let Some(folder) = writer.child_named(rbl_db::write::ROOT, folder).unwrap() else {
        return Vec::new();
    };
    let connection = writer.library().connection();
    let playlists: Vec<(String, String)> = connection
        .prepare("SELECT ID, Name FROM djmdPlaylist WHERE ParentID = ?1 AND rb_local_deleted = 0 ORDER BY Seq")
        .unwrap()
        .query_map([&folder], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    playlists
        .into_iter()
        .map(|(id, name)| {
            let tracks = connection
                .prepare(
                    "SELECT c.FolderPath, COALESCE(c.Rating, 0) FROM djmdSongPlaylist s JOIN djmdContent c ON c.ID = s.ContentID
                     WHERE s.PlaylistID = ?1 AND s.rb_local_deleted = 0 AND c.rb_local_deleted = 0 ORDER BY s.TrackNo",
                )
                .unwrap()
                .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            (name, tracks)
        })
        .collect()
}

fn export(location: &rbl_db::LibraryLocation, library: Library, root: &Path) -> ExportDbResult {
    let (genres, groups) = export_groups(library, root).unwrap();
    let result = write_rekordbox_db(location.clone(), library, root, &genres, groups).unwrap();
    assert_eq!(result.refused, Vec::<String>::new());
    result
}

#[test]
fn the_database_export_holds_no_set_and_no_folder_for_sets() {
    let dir = temp_library(
        "sets-db",
        &[
            "lib/House/2024/a.mp3",
            "lib/01 Sets/2024/filed.mp3",
            "lib/01 Sets/to-file.mp3",
        ],
    );
    let root = dir.join("lib");
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
    assert_eq!(export(&location, Library::Electronic, &root).added_count, 1);
    let writer = rbl_db::write::Writer::open(location, dir.join("backup")).unwrap();
    assert_eq!(
        writer.child_named(rbl_db::write::ROOT, "01 Sets").unwrap(),
        None
    );
    for set in ["01 Sets/2024/filed.mp3", "01 Sets/to-file.mp3"] {
        assert_eq!(writer.track_id_at(&root.join(set)).unwrap(), None, "{set}");
    }
    drop(writer);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn commercial_export_files_genres_under_one_folder() {
    let dir = temp_library(
        "commercial-db",
        &["lib/Pop/a.mp3", "lib/Trance/t.mp3", "lib/Dance/d.mp3"],
    );
    let (root, backup) = (dir.join("lib"), dir.join("backup"));
    write_mp3(&root.join("Pop/fav.mp3"), 5);
    write_mp3(&root.join("Schlager/fav2.mp3"), 5);
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
    let track = |path: &str, stars: i64| (text(&root.join(path)), stars);
    let list = |name: &str, tracks: Vec<(String, i64)>| (name.to_string(), tracks);

    assert_eq!(
        export(&location, Library::Commercial, &root).playlist_count,
        4
    );
    assert_eq!(
        playlists_in(&location, &backup, "Commercial"),
        [
            list(
                FAVS_PLAYLIST,
                vec![track("Pop/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
            ),
            list("Dance", vec![track("Dance/d.mp3", 0)]),
            list("Pop", vec![track("Pop/a.mp3", 0), track("Pop/fav.mp3", 5)]),
            list("Schlager", vec![track("Schlager/fav2.mp3", 5)]),
            list("Trance", vec![track("Trance/t.mp3", 0)]),
        ]
    );

    // A hand-made playlist, a genre emptied, one deleted in Finder, and a track sorted into another genre.
    let mut writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    let folder = writer
        .child_named(rbl_db::write::ROOT, "Commercial")
        .unwrap()
        .unwrap();
    let id = writer
        .track_id_at(&root.join("Pop/fav.mp3"))
        .unwrap()
        .unwrap();
    let by_hand = writer.create_playlist("Opening set", &folder).unwrap();
    writer
        .set_tracks(&by_hand, std::slice::from_ref(&id))
        .unwrap();
    drop(writer);
    fs::remove_file(root.join("Trance/t.mp3")).unwrap();
    fs::remove_dir_all(root.join("Dance")).unwrap();
    fs::rename(root.join("Pop/fav.mp3"), root.join("Schlager/fav.mp3")).unwrap();

    let second = export(&location, Library::Commercial, &root);
    assert_eq!(
        (
            second.relocated_count,
            second.added_count,
            second.deleted_count
        ),
        (1, 0, 1)
    );
    assert_eq!(
        playlists_in(&location, &backup, "Commercial"),
        [
            list(
                FAVS_PLAYLIST,
                vec![track("Schlager/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
            ),
            list("Dance", vec![]),
            list("Opening set", vec![track("Schlager/fav.mp3", 5)]),
            list("Pop", vec![track("Pop/a.mp3", 0)]),
            list(
                "Schlager",
                vec![track("Schlager/fav.mp3", 5), track("Schlager/fav2.mp3", 5)]
            ),
        ]
    );
    let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
    assert_eq!(
        writer.track_id_at(&root.join("Schlager/fav.mp3")).unwrap(),
        Some(id),
        "keeps its row and cues"
    );
    drop(writer);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn exports_leave_the_other_library_alone() {
    for commercial_first in [false, true] {
        let dir = temp_library(
            &format!("both-{commercial_first}"),
            &["e/House/2024/a.mp3", "c/House/b.mp3"],
        );
        write_mp3(&dir.join("e/House/2024/fav-e.mp3"), 5);
        write_mp3(&dir.join("c/House/fav-c.mp3"), 5);
        fs::create_dir_all(dir.join("db")).unwrap();
        let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
        let electronic = (Library::Electronic, dir.join("e"), "House");
        let commercial = (Library::Commercial, dir.join("c"), "Commercial");
        let (first, second) = if commercial_first {
            (commercial, electronic)
        } else {
            (electronic, commercial)
        };
        let names = |folder: &str| -> Vec<(String, usize)> {
            playlists_in(&location, &dir.join("backup"), folder)
                .into_iter()
                .map(|(name, tracks)| (name, tracks.len()))
                .collect()
        };
        let list = |name: &str, tracks: usize| (name.to_string(), tracks);

        export(&location, first.0, &first.1);
        let before = playlists_in(&location, &dir.join("backup"), first.2);
        // The second run also has something to clean up.
        for _ in 0..2 {
            export(&location, second.0, &second.1);
            assert_eq!(
                playlists_in(&location, &dir.join("backup"), first.2),
                before
            );
            fs::remove_file(walk_first(&second.1)).unwrap();
        }
        assert_eq!(names(first.2).len(), 2);
        let again = export(&location, first.0, &first.1);
        assert_eq!(
            (
                again.added_count,
                again.removed_count,
                again.relocated_count,
                again.deleted_count
            ),
            (0, 0, 0, 0)
        );
        assert_eq!(
            playlists_in(&location, &dir.join("backup"), first.2),
            before
        );

        let year_or_genre = if commercial_first { "House" } else { "2024" };
        assert_eq!(
            names(first.2),
            [list(FAVS_PLAYLIST, 1), list(year_or_genre, 2)]
        );
        fs::remove_dir_all(dir).unwrap();
    }
}

fn walk_first(root: &Path) -> PathBuf {
    let mut files: Vec<_> = library_files(root).collect();
    files.sort();
    files.remove(0)
}

#[test]
fn unreadable_folders_stop_the_export_and_lose_nothing() {
    use std::os::unix::fs::PermissionsExt;
    let dir = temp_library(
        "unreadable",
        &[
            "c/Pop/sub/a.mp3",
            "e/House/2024/sub/b.mp3",
            "c/00 New/new.mp3",
        ],
    );
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
    for (library, root, folder, locked) in [
        (Library::Commercial, "c", "Commercial", "Pop"),
        (Library::Commercial, "c", "Commercial", "Pop/sub"),
        (Library::Electronic, "e", "House", "House/2024"),
    ] {
        let root = dir.join(root);
        export(&location, library, &root);
        let before = playlists_in(&location, &dir.join("backup"), folder);
        let set_mode = |mode| {
            fs::set_permissions(root.join(locked), fs::Permissions::from_mode(mode)).unwrap()
        };
        set_mode(0o000);
        let refused = export_groups(library, &root).is_err();
        set_mode(0o755);
        assert!(refused, "{locked}");
        let again = export(&location, library, &root);
        assert_eq!(
            (again.added_count, again.removed_count, again.deleted_count),
            (0, 0, 0)
        );
        assert_eq!(playlists_in(&location, &dir.join("backup"), folder), before);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn names_taken_in_rekordbox_stop_the_export_before_it_writes() {
    use rbl_db::write::{Writer, ROOT};
    let dir = temp_library("taken", &["lib/Dance/d.mp3", "lib/Pop/a.mp3"]);
    let root = dir.join("lib");
    for case in [
        "genre is a folder",
        "favourites is a folder",
        "Commercial is a playlist",
    ] {
        let db = dir.join(case);
        fs::create_dir_all(&db).unwrap();
        let location = rbl_db::fixture::build(&db, Default::default()).unwrap();
        let mut writer = Writer::open(location.clone(), dir.join("backup")).unwrap();
        if case.starts_with("Commercial") {
            writer.create_playlist("Commercial", ROOT).unwrap();
        } else {
            let folder = writer.create_folder("Commercial", ROOT).unwrap();
            writer
                .create_folder(
                    if case.starts_with("genre") {
                        "Pop"
                    } else {
                        FAVS_PLAYLIST
                    },
                    &folder,
                )
                .unwrap();
        }
        drop(writer);
        let (genres, groups) = export_groups(Library::Commercial, &root).unwrap();
        let error = write_rekordbox_db(
            location.clone(),
            Library::Commercial,
            &root,
            &genres,
            groups,
        )
        .err()
        .unwrap();
        assert!(error.contains("Rename it in rekordbox"), "{case}: {error}");
        let writer = Writer::open(location, dir.join("backup")).unwrap();
        assert_eq!(
            writer.track_id_at(&root.join("Dance/d.mp3")).unwrap(),
            None,
            "{case}"
        );
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn renamed_genres_keep_their_rekordbox_rows() {
    let dir = temp_library(
        "renamed",
        &["lib/Pop/A/i.mp3", "lib/Pop/B/i.mp3", "lib/trance/t.mp3"],
    );
    let (root, backup) = (dir.join("lib"), dir.join("backup"));
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();
    let ids = |paths: [&str; 3]| {
        let writer = rbl_db::write::Writer::open(location.clone(), &backup).unwrap();
        paths.map(|path| writer.track_id_at(&root.join(path)).unwrap().expect(path))
    };
    export(&location, Library::Commercial, &root);
    let before = ids(["Pop/A/i.mp3", "Pop/B/i.mp3", "trance/t.mp3"]);
    fs::rename(root.join("Pop"), root.join("Hits")).unwrap();
    fs::rename(root.join("trance"), root.join("Trance")).unwrap();
    let result = export(&location, Library::Commercial, &root);
    assert_eq!(
        (
            result.relocated_count,
            result.added_count,
            result.removed_count
        ),
        (3, 0, 0)
    );
    assert_eq!(
        ids(["Hits/A/i.mp3", "Hits/B/i.mp3", "Trance/t.mp3"]),
        before
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn rated_mp3_carries_its_stars_into_rekordbox_on_import() {
    let dir = std::env::temp_dir().join(format!("cratekeeper-fav-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("db")).unwrap();
    let location = rbl_db::fixture::build(&dir.join("db"), Default::default()).unwrap();

    let path = dir.join("Techno").join("2020").join("fav.mp3");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut frame = vec![0xFF, 0xFB, 0x90, 0x64];
    frame.resize(417, 0);
    fs::write(&path, frame.repeat(200)).unwrap();
    write_mp3_rating(&path, 5).unwrap();

    let genres = ["Techno".to_string()];
    let groups = genre_year_tracks(Library::Electronic, &dir, &genres).unwrap();
    let result =
        write_rekordbox_db(location.clone(), Library::Electronic, &dir, &genres, groups).unwrap();
    assert_eq!(result.refused, Vec::<String>::new());
    assert_eq!((result.added_count, result.favorite_count), (1, 1));

    fs::remove_dir_all(dir).unwrap();
}
