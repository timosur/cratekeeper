//! Sleeve stickers and which of them were printed.

use crate::vinyl::drafts::{valid_id, DRAFTS_DIR};
use crate::vinyl::records::{collect_records, fill_from_rekordbox, VinylRecord};
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

fn printed_file(root: &Path) -> PathBuf {
    root.join(DRAFTS_DIR[0]).join("printed.json")
}

/// IDs of the records whose sticker has been printed.
fn load_printed(root: &Path) -> Result<BTreeSet<String>, String> {
    let path = printed_file(root);
    match fs::read_to_string(&path) {
        Ok(text) => {
            serde_json::from_str(&text).map_err(|e| format!("{} is damaged: {e}", path.display()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeSet::new()),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

#[derive(Serialize)]
pub(crate) struct StickerData {
    records: Vec<VinylRecord>,
    printed: BTreeSet<String>,
    /// Set when keys or BPMs are missing from the tags and rekordbox could not be asked.
    rekordbox_error: Option<String>,
}

#[tauri::command(async)]
pub(crate) fn vinyl_stickers(root: String) -> Result<StickerData, String> {
    let root = Path::new(&root);
    let printed = load_printed(root)?;
    let mut records = collect_records(root);
    let incomplete = records
        .iter()
        .flat_map(|record| &record.tracks)
        .any(|t| t.key.is_empty() || t.bpm.is_empty());
    let rekordbox_error = if incomplete {
        rbl_db::detect()
            .map_err(|e| e.to_string())
            .and_then(|location| fill_from_rekordbox(&mut records, location))
            .err()
    } else {
        None
    };
    Ok(StickerData {
        records,
        printed,
        rekordbox_error,
    })
}

/// Remembers that these records' stickers were printed. Returns all printed IDs.
#[tauri::command]
pub(crate) fn vinyl_mark_printed(
    root: String,
    ids: Vec<String>,
) -> Result<BTreeSet<String>, String> {
    let root = Path::new(&root);
    let mut printed = load_printed(root)?;
    for id in ids {
        valid_id(&id)?;
        printed.insert(id);
    }
    let path = printed_file(root);
    fs::create_dir_all(root.join(DRAFTS_DIR[0]))
        .map_err(|e| format!("Could not create the _VINYL folder: {e}"))?;
    let json = serde_json::to_string_pretty(&printed).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    Ok(printed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;
    use std::fs;

    #[test]
    fn printed_ids_round_trip() {
        let root = temp_root("printed");
        let root_s = root.to_string_lossy().to_string();
        assert!(load_printed(&root).unwrap().is_empty());
        vinyl_mark_printed(root_s.clone(), vec!["000017".into(), "000016".into()]).unwrap();
        vinyl_mark_printed(root_s.clone(), vec!["000017".into(), "000020".into()]).unwrap();
        assert_eq!(
            load_printed(&root).unwrap().into_iter().collect::<Vec<_>>(),
            ["000016", "000017", "000020"]
        );
        assert!(vinyl_mark_printed(root_s.clone(), vec!["../x".into()]).is_err());
        // A damaged file is reported, not overwritten.
        fs::write(printed_file(&root), "oops").unwrap();
        assert!(vinyl_mark_printed(root_s, vec!["000021".into()]).is_err());
        assert_eq!(fs::read_to_string(printed_file(&root)).unwrap(), "oops");
        fs::remove_dir_all(root).unwrap();
    }
}
