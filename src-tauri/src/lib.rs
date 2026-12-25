mod backup;
mod beats;
mod card;
mod export;
mod intake;
mod library;
mod moves;
mod phone;
mod playlists;
mod release_year;
mod scan;
mod sets;
mod tags;
#[cfg(test)]
mod test_support;
mod vinyl;
mod waveform;

#[allow(clippy::expect_used)] // nothing to recover to when the app cannot start
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            phone::setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library::detect_library_root,
            library::check_library_root,
            library::create_incoming_dir,
            scan::scan_library,
            library::create_genre,
            moves::sort_track,
            release_year::lookup_release_year,
            moves::trash_track,
            moves::resolve_duplicate,
            moves::undo_move,
            moves::move_to_other_library,
            moves::move_to_incoming,
            moves::delete_track,
            export::xml::export_rekordbox_xml,
            export::db::export_rekordbox_db,
            scan::find_duplicates,
            scan::find_unrated,
            scan::library_mp3s,
            tags::set_track_rating,
            waveform::track_waveform,
            beats::track_beats,
            playlists::playlists_load,
            playlists::playlists_save,
            tags::track_cover,
            sets::list_sets,
            sets::add_sets,
            sets::save_set,
            backup::backup_library,
            card::card_plan,
            card::card_sync,
            intake::spotify::load_playlist,
            intake::bandcamp::bandcamp_search,
            intake::bandcamp::bandcamp_price,
            intake::vinyl_offers::vinyl_candidates,
            intake::vinyl_offers::vinyl_offer,
            intake::vinyl_offers::vinyl_price,
            intake::files::add_files,
            vinyl::tools::vinyl_tools,
            vinyl::discogs::vinyl_has_token,
            vinyl::discogs::vinyl_set_token,
            vinyl::discogs::vinyl_clear_token,
            vinyl::discogs::vinyl_search,
            vinyl::drafts::vinyl_create_draft,
            vinyl::drafts::vinyl_list_drafts,
            vinyl::drafts::vinyl_save_draft,
            vinyl::drafts::vinyl_delete_draft,
            vinyl::recording::vinyl_audio_inputs,
            vinyl::recording::vinyl_record_start,
            vinyl::recording::vinyl_record_stop,
            vinyl::snippets::vinyl_cut,
            vinyl::finish::vinyl_finish,
            vinyl::records::vinyl_records,
            vinyl::records::vinyl_delete_record,
            vinyl::stickers::vinyl_stickers,
            vinyl::stickers::vinyl_mark_printed,
            phone::phone_configure,
            phone::phone_state,
            phone::phone_pair_code,
            phone::phone_unpair_all
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                vinyl::recording::stop_all();
            }
        });
}
