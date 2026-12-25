//! Which phones may get in: the code the Mac shows, and the tokens of the paired phones.

use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const CODE_LIFETIME: Duration = Duration::from_secs(5 * 60);
const WRONG_ENTRIES: u8 = 5;

struct Code {
    digits: String,
    until: Instant,
    wrong: u8,
}

#[derive(Debug, PartialEq)]
pub(super) enum Refused {
    Wrong,
    /// Used, too old, guessed wrong too often, or never shown.
    NoCode,
    Save(String),
}

/// Used behind one lock, so codes are checked and consumed in one step and parallel guesses count.
pub(super) struct Pairing {
    file: PathBuf,
    /// SHA-256 of each paired phone's token; the tokens themselves are never stored.
    phones: Vec<String>,
    code: Option<Code>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| format!("macOS gave no random numbers: {e}"))?;
    Ok(bytes)
}

impl Pairing {
    /// `dir` is the app's data folder. A file that can't be read means no phone is paired.
    pub(super) fn load(dir: &Path) -> Pairing {
        let file = dir.join("phones.json");
        let phones = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Pairing {
            file,
            phones,
            code: None,
        }
    }

    /// Replaces the file only once the new one is complete.
    fn save(&self, phones: &[String]) -> Result<(), String> {
        let partial = self.file.with_extension("json.partial");
        let write = || -> std::io::Result<()> {
            if let Some(dir) = self.file.parent() {
                fs::create_dir_all(dir)?;
            }
            let mut file = fs::File::create(&partial)?;
            file.write_all(&serde_json::to_vec(phones)?)?;
            file.sync_all()?;
            fs::rename(&partial, &self.file)
        };
        write().map_err(|e| format!("Couldn't save the paired phones: {e}"))
    }

    /// A new code replaces the one shown before.
    pub(super) fn new_code(&mut self, now: Instant) -> Result<String, String> {
        // Numbers above the last full million are drawn again, so every code is equally likely.
        let number = loop {
            let number = u32::from_le_bytes(random()?);
            if number < u32::MAX / 1_000_000 * 1_000_000 {
                break number % 1_000_000;
            }
        };
        let digits = format!("{number:06}");
        self.code = Some(Code {
            digits: digits.clone(),
            until: now + CODE_LIFETIME,
            wrong: 0,
        });
        Ok(digits)
    }

    pub(super) fn has_code(&self) -> bool {
        self.code.is_some()
    }

    pub(super) fn drop_code(&mut self) {
        self.code = None;
    }

    /// The token for a phone that entered the shown code.
    pub(super) fn redeem(&mut self, entered: &str, now: Instant) -> Result<String, Refused> {
        let code = self
            .code
            .as_mut()
            .filter(|code| now < code.until)
            .ok_or(Refused::NoCode);
        let Ok(code) = code else {
            self.code = None;
            return Err(Refused::NoCode);
        };
        if code.digits != entered {
            code.wrong += 1;
            if code.wrong >= WRONG_ENTRIES {
                self.code = None;
            }
            return Err(Refused::Wrong);
        }
        let token = hex(&random::<32>().map_err(Refused::Save)?);
        let mut phones = self.phones.clone();
        phones.push(hash(&token));
        self.save(&phones).map_err(Refused::Save)?;
        self.phones = phones;
        self.code = None;
        Ok(token)
    }

    pub(super) fn is_paired(&self, token: &str) -> bool {
        self.phones.contains(&hash(token))
    }

    pub(super) fn count(&self) -> usize {
        self.phones.len()
    }

    /// Takes effect at once, also when the file can't be written.
    pub(super) fn unpair_all(&mut self) -> Result<(), String> {
        self.code = None;
        self.phones.clear();
        self.save(&self.phones).map_err(|e| {
            format!("{e}. The phones are refused until you quit Cratekeeper; unpair them again.")
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;

    fn pairing(name: &str) -> (Pairing, std::path::PathBuf) {
        let dir = temp_root(name);
        (Pairing::load(&dir), dir)
    }

    fn other_than(code: &str) -> &'static str {
        if code == "000000" {
            "000001"
        } else {
            "000000"
        }
    }

    #[test]
    fn the_shown_code_pairs_once() {
        let (mut pairing, _) = pairing("code-once");
        let now = Instant::now();
        let code = pairing.new_code(now).unwrap();
        assert!(code.len() == 6 && code.chars().all(|c| c.is_ascii_digit()));
        let token = pairing.redeem(&code, now).unwrap();
        assert_eq!(token.len(), 64);
        assert!(pairing.is_paired(&token));
        assert_eq!(pairing.redeem(&code, now), Err(Refused::NoCode));
    }

    #[test]
    fn five_wrong_entries_end_the_code() {
        let (mut pairing, _) = pairing("code-wrong");
        let now = Instant::now();
        assert_eq!(pairing.redeem("123456", now), Err(Refused::NoCode));
        let code = pairing.new_code(now).unwrap();
        for _ in 0..5 {
            assert!(pairing.has_code());
            assert_eq!(pairing.redeem(other_than(&code), now), Err(Refused::Wrong));
        }
        assert!(!pairing.has_code());
        assert_eq!(pairing.redeem(&code, now), Err(Refused::NoCode));
        assert_eq!(pairing.count(), 0);
    }

    #[test]
    fn a_code_is_valid_for_five_minutes() {
        let (mut pairing, _) = pairing("code-old");
        let now = Instant::now();
        let code = pairing.new_code(now).unwrap();
        let late = now + Duration::from_secs(5 * 60);
        assert_eq!(pairing.redeem(&code, late), Err(Refused::NoCode));
        let code = pairing.new_code(now).unwrap();
        assert!(pairing.redeem(&code, late - Duration::from_secs(1)).is_ok());
    }

    #[test]
    fn paired_phones_survive_a_restart_until_unpaired() {
        let (mut pairing, dir) = pairing("restart");
        let now = Instant::now();
        let code = pairing.new_code(now).unwrap();
        let token = pairing.redeem(&code, now).unwrap();

        let saved = fs::read_to_string(dir.join("phones.json")).unwrap();
        assert!(!saved.contains(&token) && !saved.contains(&code));

        let mut restarted = Pairing::load(&dir);
        assert!(restarted.is_paired(&token));
        assert!(!restarted.is_paired("something else"));
        restarted.unpair_all().unwrap();
        assert!(!restarted.is_paired(&token));
        assert!(!Pairing::load(&dir).is_paired(&token));
    }

    #[test]
    fn an_unreadable_file_means_no_phone_is_paired() {
        let (_, dir) = pairing("unreadable");
        fs::write(dir.join("phones.json"), "[\"abc\"").unwrap();
        assert_eq!(Pairing::load(&dir).count(), 0);
    }

    #[test]
    fn a_failed_write_keeps_the_old_file_and_the_code() {
        let (mut pairing, dir) = pairing("write-fails");
        let now = Instant::now();
        let code = pairing.new_code(now).unwrap();
        pairing.redeem(&code, now).unwrap();
        let before = fs::read_to_string(dir.join("phones.json")).unwrap();

        // A folder in the way of the temporary file stops the write.
        fs::create_dir(dir.join("phones.json.partial")).unwrap();
        let code = pairing.new_code(now).unwrap();
        assert!(matches!(pairing.redeem(&code, now), Err(Refused::Save(_))));
        assert_eq!(pairing.count(), 1);
        assert!(pairing.has_code());
        assert_eq!(fs::read_to_string(dir.join("phones.json")).unwrap(), before);
    }
}
