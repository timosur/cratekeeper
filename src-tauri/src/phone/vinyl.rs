//! Add vinyl for a phone: drafts, their audio and recordings, under the made-up folders.

use super::api::{refused, Failure, Open};
use super::calls::{answer, open_at, parse, text, INVALID, NOT_ALLOWED};
use super::paths::{self, Place};
use super::Shared;
use crate::library::{detect_library_root, Library};
use crate::vinyl::drafts::{
    create_draft, load_draft, release, vinyl_delete_draft, vinyl_save_draft, Draft, DraftTrack,
};
use crate::vinyl::snippets::{self, Cut};
use crate::vinyl::{finish::vinyl_finish, recording};
use serde::Deserialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateArgs {
    library: Library,
    root: String,
    discogs_id: u64,
    allow_duplicate: bool,
}

/// What a phone may change of a draft. The record ID, what came from Discogs and the cover's
/// address, which "Finish" downloads, stay as the Mac has them.
#[derive(Deserialize)]
struct Edit {
    id: String,
    created: u64,
    revision: u64,
    artist: String,
    title: String,
    label: String,
    catno: String,
    year: String,
    format: String,
    styles: String,
    notes: String,
    tracks: Vec<DraftTrack>,
}

#[derive(Deserialize)]
struct SaveArgs {
    root: String,
    draft: Edit,
}

#[derive(Deserialize)]
struct DraftArgs {
    root: String,
    id: String,
    created: u64,
}

#[derive(Deserialize)]
struct CutArgs {
    request: Cut,
}

#[derive(Deserialize)]
struct RecordArgs {
    root: String,
    id: String,
    track: usize,
    input: u32,
}

#[derive(Deserialize)]
struct StopArgs {
    recording: u64,
}

/// `fetch` asks Discogs for the release.
fn create(
    shared: &Shared,
    args: Value,
    fetch: impl FnOnce(u64) -> Result<Value, String>,
) -> Result<Value, Failure> {
    let args: CreateArgs = parse(args)?;
    let open = open_at(shared, &args.root)?;
    if open.library != args.library {
        return Err(refused(INVALID));
    }
    // The Mac's setting, not the request's: the IDs must be free in both libraries.
    let other = shared.roots().get(args.library.other());
    let created = create_draft(
        args.library,
        text(&open.root),
        other,
        args.discogs_id,
        args.allow_duplicate,
        fetch,
    )
    .map_err(refused)?;
    let created = answer(created)?;
    if !created["draft"].is_null() {
        shared.tell_drafts(args.library);
    }
    Ok(created)
}

/// The stored draft with the phone's tracks and texts.
fn edited(stored: Draft, edit: Edit) -> Draft {
    let imported = |track: &DraftTrack| (track.rating, track.bpm, track.key.clone());
    let tracks = edit
        .tracks
        .into_iter()
        .map(|mut track| {
            // Values from the old import can only be sent back, not made up.
            let sent = imported(&track);
            if !stored.tracks.iter().any(|known| imported(known) == sent) {
                (track.rating, track.bpm, track.key) = (None, None, None);
            }
            track
        })
        .collect();
    Draft {
        created: edit.created,
        revision: edit.revision,
        artist: edit.artist,
        title: edit.title,
        label: edit.label,
        catno: edit.catno,
        year: edit.year,
        format: edit.format,
        styles: edit.styles,
        notes: edit.notes,
        tracks,
        ..stored
    }
}

fn save(shared: &Shared, open: &Open, edit: Edit) -> Result<Value, Failure> {
    let stored = load_draft(&open.root, &edit.id).map_err(refused)?;
    // It reads the draft again and refuses a change made in between by its revision.
    let saved = vinyl_save_draft(text(&open.root), edited(stored, edit)).map_err(refused)?;
    shared.tell_drafts(open.library);
    answer(saved)
}

fn finish(shared: &Shared, open: &Open, id: String, created: u64) -> Result<Value, Failure> {
    let written = vinyl_finish(text(&open.root), id, created).map_err(refused)?;
    for file in &written {
        shared.tell(open, None, Some(Path::new(file)));
    }
    shared.tell_drafts(open.library);
    answer(written)
}

fn cut(shared: &Shared, CutArgs { request }: CutArgs) -> Result<Value, Failure> {
    let open = open_at(shared, &request.root)?;
    let source = paths::file(&open, &request.source, &[Place::Draft])?;
    let draft = snippets::vinyl_cut(Cut {
        root: text(&open.root),
        source: text(&source),
        ..request
    })
    .map_err(refused)?;
    shared.tell_drafts(open.library);
    answer(draft)
}

/// A phone is never told of a folder the Mac no longer has, so what phones record there ends here.
pub(super) fn end_strays(shared: &Shared) {
    let roots = shared.roots();
    let chosen: Vec<PathBuf> = [Library::Electronic, Library::Commercial]
        .into_iter()
        .filter_map(|library| detect_library_root(library, roots.get(library)).ok())
        .map(|found| PathBuf::from(found.root))
        .collect();
    recording::end_phone_recordings_outside(&chosen);
}

pub(super) fn change(shared: &Shared, command: &str, args: Value) -> Result<Value, Failure> {
    match command {
        "vinyl_create_draft" => create(shared, args, release),
        "vinyl_save_draft" => {
            let args: SaveArgs = parse(args)?;
            save(shared, &open_at(shared, &args.root)?, args.draft)
        }
        "vinyl_delete_draft" => {
            let args: DraftArgs = parse(args)?;
            let open = open_at(shared, &args.root)?;
            vinyl_delete_draft(text(&open.root), args.id, args.created).map_err(refused)?;
            shared.tell_drafts(open.library);
            Ok(Value::Null)
        }
        "vinyl_finish" => {
            let args: DraftArgs = parse(args)?;
            finish(shared, &open_at(shared, &args.root)?, args.id, args.created)
        }
        "vinyl_cut" => cut(shared, parse(args)?),
        "vinyl_record_start" => {
            end_strays(shared);
            let args: RecordArgs = parse(args)?;
            let open = open_at(shared, &args.root)?;
            let limit = Some(shared.recording_limit);
            let number =
                recording::start(&open.root, &args.id, args.track, args.input, limit, |_| {});
            answer(number.map_err(refused)?)
        }
        "vinyl_record_stop" => {
            end_strays(shared);
            let args: StopArgs = parse(args)?;
            answer(recording::stop(args.recording, true).map_err(refused)?)
        }
        _ => Err(refused(NOT_ALLOWED)),
    }
}

#[cfg(test)]
mod tests {
    use super::super::api::tests::Running;
    use super::super::calls::NOT_ALLOWED;
    use super::super::changes::tests::refused;
    use super::super::paths;
    use crate::test_support::{temp_library, text, write_mp3, write_tagged_mp3};
    use crate::vinyl::drafts::{draft_dir, load_draft, save_draft, Draft, DraftTrack};
    use crate::vinyl::recording::{test_recording, wait_for_audio};
    use crate::vinyl::tools::find_tool;
    use serde_json::{json, Value};
    use std::path::Path;
    use std::process::Command;

    const LIBRARIES: [&str; 2] = ["electronic", "commercial"];

    fn phone(name: &str) -> Running {
        Running::new(&format!("vinyl-{name}"), &[], &[])
    }

    fn root<'a>(phone: &'a Running, library: &str) -> &'a Path {
        if library == "electronic" {
            &phone.electronic
        } else {
            &phone.commercial
        }
    }

    fn draft(root: &Path, snippet: bool) -> Draft {
        let draft = Draft {
            id: "000001".into(),
            discogs_id: Some(7),
            discogs_url: "https://www.discogs.com/release/7".into(),
            title: "Lux EP".into(),
            tracks: vec![DraftTrack {
                position: "A1".into(),
                artist: "D".into(),
                title: "Raven".into(),
                snippet: snippet.then(|| "snippet-1.mp3".into()),
                rating: Some(4),
                bpm: Some(120),
                key: Some("8A".into()),
            }],
            ..Default::default()
        };
        save_draft(root, &draft).unwrap();
        if snippet {
            write_mp3(&draft_dir(root, "000001").unwrap().join("snippet-1.mp3"), 0);
        }
        draft
    }

    fn save(phone: &Running, library: &str, draft: &Value) -> Result<Value, String> {
        let args = json!({ "root": format!("/{library}"), "draft": draft });
        phone.call("vinyl_save_draft", args)
    }

    fn drafts_told(phone: &Running) -> Vec<String> {
        phone
            .told()
            .iter()
            .filter(|change| change["drafts"] == json!(true))
            .map(|change| change["library"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn a_phone_saves_the_tracks_and_texts_but_not_what_came_from_discogs() {
        // Whoever asked for the cover would be seen here.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let foreign = format!("http://{}/cover.jpg", listener.local_addr().unwrap());
        for library in LIBRARIES {
            let phone = phone(&format!("save-{library}"));
            let root = root(&phone, library);
            let stored = draft(root, true);
            let mut sent = serde_json::to_value(&stored).unwrap();
            sent["cover_url"] = json!(foreign);
            sent["discogs_id"] = json!(99);
            sent["discogs_url"] = json!("http://elsewhere");
            sent["title"] = json!("Lux");
            sent["tracks"][0]["title"] = json!("Crow");
            sent["tracks"][0]["rating"] = json!(1);
            sent["tracks"]
                .as_array_mut()
                .unwrap()
                .push(json!({ "position": "B1", "artist": "D", "title": "New" }));

            let saved = save(&phone, library, &sent).unwrap();

            let kept = load_draft(root, "000001").unwrap();
            assert_eq!(serde_json::to_value(&kept).unwrap(), saved);
            assert_eq!((kept.title.as_str(), kept.revision), ("Lux", 1));
            assert_eq!(kept.discogs_id, stored.discogs_id);
            assert_eq!(kept.discogs_url, stored.discogs_url);
            assert_eq!(kept.cover_url, "");
            assert_eq!(kept.tracks[0].title, "Crow");
            // A rating the stored draft doesn't have is not taken, with the values that go with it.
            assert_eq!(kept.tracks[0].rating, None);
            assert_eq!(kept.tracks[1].title, "New");
            assert_eq!(drafts_told(&phone), [library]);

            for snippet in ["snippet-9.mp3", "../x.mp3", "draft.json", "snippet-/../x"] {
                let mut wrong = saved.clone();
                wrong["tracks"][0]["snippet"] = json!(snippet);
                let message = save(&phone, library, &wrong).unwrap_err();
                assert!(message.starts_with("Unknown snippet"), "{message}");
            }
            let mut other = saved.clone();
            other["id"] = json!("000009");
            assert_eq!(
                save(&phone, library, &other),
                refused("This draft no longer exists.")
            );
            other["id"] = json!("../../x");
            assert!(save(&phone, library, &other).is_err());
            assert_eq!(
                save(&phone, library, &serde_json::to_value(&stored).unwrap()),
                refused("This draft was changed on another device. Open it again.")
            );
            assert_eq!(load_draft(root, "000001").unwrap(), kept);
        }
        assert!(listener.accept().is_err(), "the sent address was asked for");
    }

    #[test]
    fn imported_values_stay_with_a_track_a_phone_edits() {
        let phone = phone("values");
        let stored = draft(&phone.electronic, false);
        let mut sent = serde_json::to_value(&stored).unwrap();
        sent["tracks"][0]["title"] = json!("Crow");
        save(&phone, "electronic", &sent).unwrap();
        let kept = load_draft(&phone.electronic, "000001").unwrap();
        let track = &kept.tracks[0];
        assert_eq!(
            (track.rating, track.bpm, track.key.as_deref()),
            (Some(4), Some(120), Some("8A"))
        );
    }

    #[test]
    fn a_draft_a_phone_creates_counts_the_records_of_the_library_the_mac_has() {
        let release = |id: u64| -> Result<Value, String> {
            Ok(json!({ "id": id, "title": "Lux EP", "labels": [{ "name": "L", "catno": "C1" }] }))
        };
        for library in LIBRARIES {
            let phone = phone(&format!("create-{library}"));
            let other = if library == "electronic" {
                "commercial"
            } else {
                "electronic"
            };
            write_mp3(
                &root(&phone, other).join("00 New/[VINYL 000140-A1] A - B.mp3"),
                0,
            );
            let args = |root: &str| {
                json!({ "library": library, "root": root, "otherRoot": "/nowhere",
                        "discogsId": 7, "allowDuplicate": false })
            };

            let created =
                super::create(&phone.phone.shared, args(&format!("/{library}")), release).unwrap();

            assert_eq!(created["draft"]["id"], json!("000141"));
            assert_eq!(
                load_draft(root(&phone, library), "000141").unwrap().title,
                "Lux EP"
            );
            assert_eq!(drafts_told(&phone), [library]);
            let again =
                super::create(&phone.phone.shared, args(&format!("/{library}")), release).unwrap();
            assert_eq!(again["existing_id"], json!("000141"));
            assert_eq!(drafts_told(&phone), [""; 0]);
            let real = text(root(&phone, library));
            assert_eq!(
                super::create(&phone.phone.shared, args(&real), release)
                    .unwrap_err()
                    .1,
                paths::OUTSIDE
            );
            // The other library's disk is gone on the Mac: no ID, whatever the phone says.
            let gone = temp_library(&format!("phone-vinyl-gone-{library}"), &[]);
            let here = root(&phone, library).to_path_buf();
            if library == "electronic" {
                phone.choose(&here, &gone);
            } else {
                phone.choose(&gone, &here);
            }
            let message = super::create(&phone.phone.shared, args(&format!("/{library}")), release)
                .unwrap_err()
                .1;
            assert!(message.contains("is missing"), "{message}");
        }
    }

    #[test]
    fn a_phone_deletes_and_finishes_drafts_and_the_window_is_told() {
        for library in LIBRARIES {
            let phone = phone(&format!("finish-{library}"));
            let root = root(&phone, library);
            let on = |command: &str| finish_or_delete(&phone, library, command);
            draft(root, false);
            assert_eq!(on("vinyl_finish"), refused("Missing snippets: A1"));
            assert_eq!(drafts_told(&phone), [""; 0]);
            assert_eq!(on("vinyl_delete_draft"), Ok(Value::Null));
            assert!(root.join("_BACKUP_ORGANIZE/_TRASH/draft-000001").is_dir());
            assert_eq!(drafts_told(&phone), [library]);

            draft(root, true);
            let name = "[VINYL 000001-A1] D - Raven.mp3";
            assert_eq!(
                on("vinyl_finish"),
                Ok(json!([format!("/{library}/00 New/{name}")]))
            );
            assert!(root.join("00 New").join(name).is_file());
            let told = phone.told();
            assert_eq!(told[0]["arrived"]["file_name"], json!(name));
            assert_eq!(told.last().unwrap()["drafts"], json!(true));
            assert_eq!(on("vinyl_finish"), refused("This draft no longer exists."));
        }
    }

    /// A sine as the draft's audio; None without ffmpeg.
    fn tone(root: &Path, name: &str, seconds: u32) -> Option<()> {
        let ffmpeg = find_tool("ffmpeg")?;
        let source = format!("sine=duration={seconds}");
        let made = Command::new(ffmpeg)
            .args(["-loglevel", "error", "-f", "lavfi", "-i", &source])
            .arg(draft_dir(root, "000001").unwrap().join(name))
            .status()
            .unwrap();
        assert!(made.success());
        Some(())
    }

    const CHANGED: &str = "This draft was changed on another device. Open it again.";
    const RECORDING: &str = "A recording for this draft is running. Stop it first.";
    const ENDED: &str = "A recording for this draft has ended and is not saved yet. Stop it first.";
    const GONE: &str = "This draft no longer exists.";

    fn listed(phone: &Running, library: &str) -> Value {
        let args = json!({ "root": format!("/{library}") });
        phone.call("vinyl_list_drafts", args).unwrap()[0].clone()
    }

    /// The first track of `opened` unless `track` names another; the source is the draft's tone.
    fn cut(phone: &Running, library: &str, opened: &Value, track: usize) -> Result<Value, String> {
        let source = format!("/{library}/_VINYL/drafts/000001/source-1.wav");
        cut_from(phone, library, &source, opened, track)
    }

    fn cut_from(
        phone: &Running,
        library: &str,
        source: &str,
        opened: &Value,
        track: usize,
    ) -> Result<Value, String> {
        let args = json!({ "request": { "root": format!("/{library}"), "id": "000001",
                           "created": opened["created"], "track": track,
                           "position": opened["tracks"][track]["position"],
                           "source": source, "start": 0.5, "end": 1.5 } });
        phone.call("vinyl_cut", args)
    }

    fn finish_or_delete(phone: &Running, library: &str, command: &str) -> Result<Value, String> {
        let args = json!({ "root": format!("/{library}"), "id": "000001", "created": 0 });
        phone.call(command, args)
    }

    #[test]
    fn a_cut_never_lands_on_a_track_that_took_its_place() {
        for library in LIBRARIES {
            let phone = phone(&format!("moved-{library}"));
            let root = root(&phone, library);
            let mut stored = draft(root, false);
            let named = |position: &str| DraftTrack {
                position: position.into(),
                title: position.into(),
                ..Default::default()
            };
            stored.tracks = vec![named("A1"), named("A2"), named("B1")];
            stored.tracks[2].snippet = Some("snippet-1.mp3".into());
            save_draft(root, &stored).unwrap();
            let kept = draft_dir(root, "000001").unwrap().join("snippet-1.mp3");
            write_mp3(&kept, 0);
            if tone(root, "source-1.wav", 3).is_none() {
                return;
            }
            let opened = listed(&phone, library);

            // Elsewhere, A1 is removed and B2 added: still three tracks, but B1 is now the second.
            let mut sent = opened.clone();
            let tracks = sent["tracks"].as_array_mut().unwrap();
            tracks.remove(0);
            tracks.push(json!({ "position": "B2", "artist": "", "title": "B2" }));
            save(&phone, library, &sent).unwrap();

            assert_eq!(cut(&phone, library, &opened, 1), refused(CHANGED));
            let now = load_draft(root, "000001").unwrap();
            assert_eq!(now.tracks[1].snippet.as_deref(), Some("snippet-1.mp3"));
            assert!(kept.is_file());

            // A change to another track is no reason to refuse.
            let opened = listed(&phone, library);
            let mut sent = opened.clone();
            sent["tracks"][2]["title"] = json!("Elsewhere");
            sent["title"] = json!("Elsewhere");
            save(&phone, library, &sent).unwrap();
            let saved = cut(&phone, library, &opened, 0).unwrap();
            assert!(saved["tracks"][0]["snippet"].is_string());
            assert_eq!(saved["tracks"][2]["title"], json!("Elsewhere"));
        }
    }

    #[test]
    fn a_recording_is_saved_to_its_track_after_the_mac_corrected_that_track_s_title() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        for library in LIBRARIES {
            let phone = phone(&format!("retitled-{library}"));
            let root = root(&phone, library);
            draft(root, false);
            let opened = listed(&phone, library);
            let recording = start(&phone, library).unwrap();
            wait_for_audio(Some(20_000));

            // Meanwhile the Mac corrects A1's title.
            let mut corrected = load_draft(root, "000001").unwrap();
            corrected.tracks[0].title = "Raven (Original Mix)".into();
            super::vinyl_save_draft(text(root), corrected).unwrap();

            let source = stop(&phone, &recording).unwrap();
            let args = json!({ "request": { "root": format!("/{library}"), "id": "000001",
                               "created": opened["created"], "track": 0,
                               "position": opened["tracks"][0]["position"],
                               "source": source, "start": 0.0, "end": null } });
            let saved = phone.call("vinyl_cut", args).unwrap();
            assert!(saved["tracks"][0]["snippet"].is_string());
            assert_eq!(saved["tracks"][0]["title"], json!("Raven (Original Mix)"));
        }
    }

    #[test]
    fn audio_left_in_a_finished_draft_goes_to_the_trash_next_to_what_is_there() {
        for library in LIBRARIES {
            let phone = phone(&format!("leftover-{library}"));
            let root = root(&phone, library);
            draft(root, true);
            let dir = draft_dir(root, "000001").unwrap();
            std::fs::write(dir.join("source-5.wav"), b"take").unwrap();
            std::fs::write(dir.join("source-6.m4a"), b"download").unwrap();
            let trash = root.join("_BACKUP_ORGANIZE/_TRASH");
            std::fs::create_dir_all(trash.join("draft-000001")).unwrap();
            std::fs::write(trash.join("draft-000001/source-5.wav"), b"older").unwrap();

            finish_or_delete(&phone, library, "vinyl_finish").unwrap();

            assert!(!dir.exists());
            let read = |path: &str| std::fs::read(trash.join(path)).unwrap();
            assert_eq!(read("draft-000001/source-5.wav"), b"older");
            assert_eq!(read("draft-000001 (1)/source-5.wav"), b"take");
            assert_eq!(read("draft-000001 (1)/source-6.m4a"), b"download");

            // No trash to move it to: nothing is finished and nothing removed.
            std::fs::remove_dir_all(root.join("00 New")).unwrap();
            std::fs::create_dir(root.join("00 New")).unwrap();
            draft(root, true);
            std::fs::write(dir.join("source-7.wav"), b"take").unwrap();
            std::fs::remove_dir_all(&trash).unwrap();
            std::fs::write(&trash, b"in the way").unwrap();
            let refused = finish_or_delete(&phone, library, "vinyl_finish").unwrap_err();
            assert!(refused.starts_with("Nothing was finished"), "{refused}");
            assert_eq!(std::fs::read(dir.join("source-7.wav")).unwrap(), b"take");
            assert!(load_draft(root, "000001").is_ok());
            assert_eq!(std::fs::read_dir(root.join("00 New")).unwrap().count(), 0);
        }
    }

    #[test]
    fn a_draft_is_neither_finished_nor_deleted_while_any_recording_runs_for_it() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        for library in LIBRARIES {
            let phone = phone(&format!("running-{library}"));
            let root = root(&phone, library);
            draft(root, true);
            // The Mac's own window has no limit; a phone's recording has one.
            for limit in [None, Some(60)] {
                let number =
                    crate::vinyl::recording::start(root, "000001", 0, 0, limit, |_| {}).unwrap();
                wait_for_audio(Some(10_000));
                for command in ["vinyl_delete_draft", "vinyl_finish"] {
                    assert_eq!(
                        finish_or_delete(&phone, library, command),
                        refused(RECORDING)
                    );
                }
                assert!(load_draft(root, "000001").is_ok());
                assert_eq!(root.join("00 New").read_dir().unwrap().count(), 0);
                crate::vinyl::recording::stop(number, false).unwrap();
            }
        }
    }

    #[test]
    fn a_recording_that_ended_unsaved_holds_off_finish_and_goes_to_the_trash_with_its_draft() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        for library in LIBRARIES {
            let mut phone = phone(&format!("ended-{library}"));
            limit_recordings(&mut phone, 1);
            let root = root(&phone, library).to_path_buf();
            draft(&root, true);
            let dir = draft_dir(&root, "000001").unwrap();
            let recording = start(&phone, library).unwrap();
            wait_for_audio(None);
            let audio = dir.join(format!("source-{recording}.wav"));

            assert_eq!(
                finish_or_delete(&phone, library, "vinyl_finish"),
                refused(ENDED)
            );
            assert!(audio.is_file() && load_draft(&root, "000001").is_ok());
            assert_eq!(state(&phone).len(), 1);

            // Deleted: the draft's folder, the audio with it, is in the trash.
            finish_or_delete(&phone, library, "vinyl_delete_draft").unwrap();
            assert_eq!(state(&phone), [] as [Value; 0]);
            let trashed = root.join("_BACKUP_ORGANIZE/_TRASH/draft-000001");
            assert!(trashed.join(format!("source-{recording}.wav")).is_file());

            // Stopped, it no longer holds off Finish.
            draft(&root, true);
            let recording = start(&phone, library).unwrap();
            wait_for_audio(None);
            stop(&phone, &recording).unwrap();
            finish_or_delete(&phone, library, "vinyl_finish").unwrap();
        }
    }

    #[test]
    fn a_recording_in_a_folder_the_mac_no_longer_has_ends_and_keeps_its_audio() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        for library in LIBRARIES {
            let phone = phone(&format!("unchosen-{library}"));
            let old = root(&phone, library).to_path_buf();
            draft(&old, false);
            let recording = start(&phone, library).unwrap();
            wait_for_audio(Some(40_000));
            let new = temp_library(&format!("phone-vinyl-unchosen-new-{library}"), &[]);
            std::fs::create_dir_all(new.join("00 New")).unwrap();
            if library == "electronic" {
                phone.choose(&new, &phone.commercial);
            } else {
                phone.choose(&phone.electronic, &new);
            }

            let told = Value::Array(state(&phone)).to_string();
            let answer = format!("{:?}", stop(&phone, &recording));

            let real = text(&std::fs::canonicalize(&old).unwrap());
            for said in [&told, &answer] {
                assert!(
                    !said.contains(&text(&old)) && !said.contains(&real),
                    "{said}"
                );
            }
            assert_eq!(told, "[]");
            let audio = draft_dir(&old, "000001")
                .unwrap()
                .join(format!("source-{recording}.wav"));
            // A finished header: `ffmpeg` was ended, not left running.
            assert!(crate::waveform::overview(&audio).unwrap().seconds > 0.0);
            let size = std::fs::metadata(&audio).unwrap().len();
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert_eq!(std::fs::metadata(&audio).unwrap().len(), size);
        }
    }

    #[test]
    fn a_draft_that_reuses_an_id_is_not_touched_by_what_was_meant_for_the_deleted_one() {
        let release = |id: u64| -> Result<Value, String> {
            Ok(json!({ "id": id, "title": "Lux EP",
                       "tracklist": [{ "position": "A1", "title": "Raven" }] }))
        };
        for library in LIBRARIES {
            let phone = phone(&format!("reused-{library}"));
            let root = root(&phone, library);
            let create = || {
                let args = json!({ "library": library, "root": format!("/{library}"),
                                   "discogsId": 7, "allowDuplicate": true });
                super::create(&phone.phone.shared, args, release).unwrap()["draft"].clone()
            };
            let old = create();
            let delete = |draft: &Value, command: &str| {
                let args = json!({ "root": format!("/{library}"), "id": draft["id"],
                                   "created": draft["created"] });
                phone.call(command, args)
            };
            delete(&old, "vinyl_delete_draft").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
            let new = create();
            assert_eq!(new["id"], old["id"]);
            let stored = load_draft(root, "000001").unwrap();

            let mut edit = old.clone();
            edit["title"] = json!("Typed in the old editor");
            assert_eq!(save(&phone, library, &edit), refused(GONE));
            if tone(root, "source-1.wav", 3).is_some() {
                assert_eq!(cut(&phone, library, &old, 0), refused(GONE));
            }
            for command in ["vinyl_finish", "vinyl_delete_draft"] {
                assert_eq!(delete(&old, command), refused(GONE), "{command}");
            }
            assert_eq!(load_draft(root, "000001").unwrap(), stored);
            assert_eq!(delete(&new, "vinyl_delete_draft"), Ok(Value::Null));
        }
    }

    #[test]
    fn a_phone_cuts_audio_of_the_draft_only() {
        for library in LIBRARIES {
            let phone = phone(&format!("cut-{library}"));
            let root = root(&phone, library);
            draft(root, false);
            write_tagged_mp3(&root.join("00 New/x.mp3"), "A", "T", 1);
            for source in [
                format!("/{library}/00 New/x.mp3"),
                format!("/{library}/_VINYL/drafts/000001/../../../00 New/x.mp3"),
                text(&root.join("00 New/x.mp3")),
            ] {
                let opened = listed(&phone, library);
                assert_eq!(
                    cut_from(&phone, library, &source, &opened, 0),
                    refused(paths::OUTSIDE)
                );
            }
            if tone(root, "source-1.wav", 3).is_none() {
                return;
            }
            phone.told();
            let opened = listed(&phone, library);
            let saved = cut(&phone, library, &opened, 0).unwrap();
            assert!(saved["tracks"][0]["snippet"].is_string());
            assert_eq!(drafts_told(&phone), [library]);
        }
    }

    /// Restarts phone access with another limit, once the stopped server has let go of what it shared.
    fn limit_recordings(phone: &mut Running, seconds: u32) {
        phone.turn_off();
        let asked = std::time::Instant::now();
        while std::sync::Arc::get_mut(&mut phone.phone.shared).is_none() {
            assert!(asked.elapsed().as_secs() < 30, "the server still runs");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if let Some(shared) = std::sync::Arc::get_mut(&mut phone.phone.shared) {
            shared.recording_limit = seconds;
        }
        phone.restart();
    }

    fn start(phone: &Running, library: &str) -> Result<Value, String> {
        let args = json!({ "root": format!("/{library}"), "id": "000001", "track": 0, "input": 0 });
        phone.call("vinyl_record_start", args)
    }

    fn stop(phone: &Running, recording: &Value) -> Result<Value, String> {
        phone.call("vinyl_record_stop", json!({ "recording": recording }))
    }

    fn state(phone: &Running) -> Vec<Value> {
        let state = phone.call("vinyl_record_state", json!({})).unwrap();
        state.as_array().unwrap().clone()
    }

    #[test]
    fn a_recording_goes_on_without_the_phone_and_only_one_runs() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        for library in LIBRARIES {
            let mut phone = phone(&format!("record-{library}"));
            let folder = root(&phone, library).to_path_buf();
            draft(&folder, false);
            assert_eq!(state(&phone), [] as [Value; 0]);
            let recording = start(&phone, library).unwrap();
            // Phone access off and on again, as far from the phone's page as it gets.
            phone.turn_off();
            phone.restart();
            wait_for_audio(Some(100_000));

            let running = state(&phone);
            let found = &running[0];
            assert_eq!(found["recording"], recording);
            assert_eq!(found["root"], json!(format!("/{library}")));
            assert_eq!(found["id"], json!("000001"));
            assert_eq!(
                (&found["track"], &found["position"], &found["title"]),
                (&json!(0), &json!("A1"), &json!("Raven"))
            );
            assert_eq!(found["running"], json!(true));
            assert!(found["seconds"].as_f64().unwrap() >= 1.0, "{found}");
            assert!(found["level"].as_f64().unwrap() > -90.0, "{found}");
            assert_eq!(start(&phone, library), refused("Already recording."));
            assert_eq!(
                stop(&phone, &json!(1)),
                refused("Not recording."),
                "another recording's number"
            );
            for command in ["vinyl_delete_draft", "vinyl_finish"] {
                assert_eq!(
                    finish_or_delete(&phone, library, command),
                    refused(RECORDING)
                );
            }

            let file = stop(&phone, &recording).unwrap();
            let name = file.as_str().unwrap().rsplit('/').next().unwrap();
            assert_eq!(
                file,
                json!(format!("/{library}/_VINYL/drafts/000001/{name}"))
            );
            let recorded = draft_dir(&folder, "000001").unwrap().join(name);
            assert!(crate::waveform::overview(&recorded).unwrap().seconds >= 1.0);
            assert_eq!(state(&phone), [] as [Value; 0]);
            assert_eq!(stop(&phone, &recording), refused("Not recording."));
        }
    }

    #[test]
    fn a_phone_s_recording_ends_at_the_limit_and_keeps_the_audio() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        let mut phone = phone("limit");
        assert_eq!(phone.phone.shared.recording_limit, 60 * 60);
        limit_recordings(&mut phone, 1);
        draft(&phone.commercial, false);
        let recording = start(&phone, "commercial").unwrap();
        wait_for_audio(None);

        let ended = state(&phone);
        assert_eq!(ended[0]["running"], json!(false));
        // Shown time is wall time: ffmpeg 6.1+ reads the test tone's first 0.5 s at once (`-re`).
        let shown = ended[0]["seconds"].as_f64().unwrap();
        assert!(shown == 0.0 || shown == 1.0, "{shown}");
        // An ended one that was not collected does not stand in the way.
        let second = start(&phone, "commercial").unwrap();
        for (recording, most) in [(recording, 1.1), (second, 1.1)] {
            wait_for_audio(None);
            let file = stop(&phone, &recording).unwrap();
            let name = file.as_str().unwrap().rsplit('/').next().unwrap();
            let file = draft_dir(&phone.commercial, "000001").unwrap().join(name);
            let seconds = crate::waveform::overview(&file).unwrap().seconds;
            assert!(seconds > 0.5 && seconds <= most, "{seconds}");
        }
    }

    #[test]
    fn what_only_the_mac_records_is_not_offered_to_a_phone() {
        let _one = test_recording();
        if find_tool("ffmpeg").is_none() {
            return;
        }
        let phone = phone("mac-records");
        draft(&phone.electronic, false);
        let number =
            crate::vinyl::recording::start(&phone.electronic, "000001", 0, 0, None, |_| {})
                .unwrap();
        assert_eq!(state(&phone), [] as [Value; 0]);
        assert_eq!(stop(&phone, &json!(number)), refused("Not recording."));
        assert_eq!(start(&phone, "electronic"), refused("Already recording."));
        assert_eq!(
            phone.call("vinyl_record_state", json!("x")),
            refused(super::super::calls::INVALID)
        );
        assert_ne!(
            phone.call("vinyl_record_state", json!({})),
            refused(NOT_ALLOWED)
        );
        wait_for_audio(Some(40_000));
        crate::vinyl::recording::vinyl_record_stop(number).unwrap();
    }
}
