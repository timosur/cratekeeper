//! Exports to rekordbox: what goes into which folder and playlist.

pub(crate) mod db;
#[cfg(test)]
#[allow(clippy::too_many_lines)]
mod tests;
pub(crate) mod xml;

use crate::library::{discover_genres, genre_year_tracks, Library, TrackGroup};
use std::path::Path;

/// rekordbox folder that holds all of Commercial's playlists.
pub(crate) const COMMERCIAL_FOLDER: &str = "Commercial";

/// Playlist in each genre folder holding its 5-star tracks.
pub(crate) const FAVS_PLAYLIST: &str = "★ Alltime Favs";

/// The library's genre folders and what to export as (rekordbox folder, playlist, files).
pub(crate) fn export_groups(
    library: Library,
    root: &Path,
) -> Result<(Vec<String>, Vec<TrackGroup>), String> {
    let mut genres = discover_genres(root)?;
    genres.sort();
    let groups = genre_year_tracks(library, root, &genres)?;
    if library == Library::Commercial {
        if genres.iter().any(|genre| genre == FAVS_PLAYLIST) {
            return Err(format!("The genre folder \"{FAVS_PLAYLIST}\" has the name of the favourites playlist. Rename it and export again."));
        }
        let groups = groups
            .into_iter()
            .map(|(genre, _, paths)| (COMMERCIAL_FOLDER.to_string(), genre, paths));
        return Ok((genres, groups.collect()));
    }
    if let Some(genre) = genres
        .iter()
        .find(|genre| genre.eq_ignore_ascii_case(COMMERCIAL_FOLDER))
    {
        return Err(format!(
            "Electronic has a genre folder \"{genre}\", but that name is reserved for the Commercial library in rekordbox. Rename the genre folder and export again."
        ));
    }
    Ok((genres, groups))
}
