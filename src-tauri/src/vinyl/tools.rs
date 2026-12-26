//! Finding and running ffmpeg.

use serde::Serialize;
use std::path::PathBuf;

fn find_tool_in(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    dirs.into_iter()
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

/// A GUI app does not get the shell's PATH, so Homebrew's folders are searched as well.
pub(crate) fn find_tool(name: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    find_tool_in(name, dirs)
}

pub(crate) fn tool(name: &str) -> Result<PathBuf, String> {
    find_tool(name)
        .ok_or_else(|| format!("{name} is not installed. Install it with: brew install {name}"))
}

#[derive(Serialize)]
pub(crate) struct ToolStatus {
    ffmpeg: bool,
}

#[tauri::command]
pub(crate) fn vinyl_tools() -> ToolStatus {
    ToolStatus {
        ffmpeg: find_tool("ffmpeg").is_some(),
    }
}

pub(crate) fn last_error_line(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    text.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("unknown error")
        .trim()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn tools_are_found_in_given_dirs() {
        let bin = std::env::temp_dir().join(format!("cratekeeper-bin-{}", std::process::id()));
        fs::create_dir_all(&bin).unwrap();
        assert_eq!(find_tool_in("ffmpeg", [bin.clone()]), None);
        fs::write(bin.join("ffmpeg"), b"").unwrap();
        assert_eq!(
            find_tool_in("ffmpeg", [PathBuf::from("/nonexistent"), bin.clone()]),
            Some(bin.join("ffmpeg"))
        );
        fs::remove_dir_all(bin).unwrap();
    }
}
