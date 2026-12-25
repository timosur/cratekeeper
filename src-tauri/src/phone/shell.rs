//! A pairing code for the shell: whoever connects to the socket in the app's data folder gets a new one.

use super::Shared;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use std::{fs, io};
use tokio::net::UnixListener;
use tokio::sync::watch;
use tokio::time::sleep;

/// Only for the user who runs the app. Must run on the async runtime, and only while the server
/// holds its port: that keeps a second copy of the app from taking over the socket.
pub(super) fn open(path: &Path) -> io::Result<UnixListener> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    // Left behind when the app was quit.
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let listener = UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

/// Hands out codes until phone access is turned off.
pub(super) async fn hand_out(
    listener: UnixListener,
    path: PathBuf,
    shared: Arc<Shared>,
    mut stop: watch::Receiver<()>,
) {
    loop {
        let accepted = tokio::select! {
            _ = stop.changed() => break,
            accepted = listener.accept() => accepted,
        };
        let Ok((stream, _)) = accepted else {
            // Such as too many open files; trying again at once would only spin.
            sleep(Duration::from_secs(1)).await;
            continue;
        };
        let answer = shared.new_code().unwrap_or_else(|error| error);
        // One short line always fits the empty buffer of a new connection.
        if stream.writable().await.is_ok() {
            let _ = stream.try_write(format!("{answer}\n").as_bytes());
        }
    }
    let _ = fs::remove_file(path);
}

#[cfg(test)]
mod tests {
    use super::super::tests::{client, configure, new_code, pair, phone_in, port};
    use crate::test_support::temp_root;
    use std::fs;
    use std::io::Read;
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixStream;

    #[test]
    fn a_code_from_the_shell_pairs_a_phone_and_shows_in_the_window() {
        let dir = temp_root("shell");
        let socket = dir.join("phone.sock");
        let (phone, _, shown) = phone_in(&dir);
        let ask = || {
            let mut code = String::new();
            UnixStream::connect(&socket)?.read_to_string(&mut code)?;
            std::io::Result::Ok(code)
        };
        // Left behind by an app that was quit.
        fs::create_dir_all(&dir).unwrap();
        fs::write(&socket, "").unwrap();
        configure(&phone, true, "/a").unwrap();
        let mode = fs::metadata(&socket).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);

        let in_window = new_code(&phone).unwrap();
        let line = ask().unwrap();
        let code = line.trim_end();
        assert_eq!((line.len(), code.len()), (7, 6));
        assert_eq!(*shown.lock().unwrap(), [in_window, code.to_string()]);
        let paired = pair(&client(), port(&phone), code);
        assert_eq!(paired.status().as_u16(), 204);

        configure(&phone, false, "/a").unwrap();
        assert!(ask().is_err() && !socket.exists());
        configure(&phone, true, "/a").unwrap();
        assert!(ask().is_ok());
    }
}
