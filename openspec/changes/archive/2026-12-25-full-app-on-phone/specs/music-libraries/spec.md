# Spec Delta

## MODIFIED Requirements

### Requirement: Resolving a duplicate never loses the track
Before it trashes a copy, the app SHALL check that all copies shown are still duplicates in the library. It SHALL resolve only one duplicate at a time. Copies that aren't kept SHALL go to `_BACKUP_ORGANIZE/_TRASH`.

#### Scenario: Keep one of two names
- **GIVEN** two copies with different file names
- **WHEN** the user keeps one
- **THEN** the other is in the trash, the kept file is unchanged, and `⌘Z` restores the other to its folder

#### Scenario: Second click while resolving
- **GIVEN** the user clicked Keep on one copy and it still runs
- **WHEN** the user clicks Keep on the other copy
- **THEN** the second click does nothing and the first copy stays in place

#### Scenario: Deleting or undoing while resolving
- **GIVEN** the user clicked Keep and it still runs
- **WHEN** the user deletes a track on Library or presses `⌘Z`
- **THEN** no file is moved by it and the app says "Still resolving a duplicate. Try again in a moment."

#### Scenario: Copy is gone
- **GIVEN** a shown copy was removed or renamed in Finder
- **WHEN** the user clicks Keep on any copy of that track
- **THEN** nothing is trashed, the list is updated, and the app says "Duplicates have changed. Check the list and try again."

#### Scenario: Check fails before resolving
- **WHEN** the library can't be read when the user clicks Keep
- **THEN** nothing is trashed and the app says "Duplicate check failed" with the reason

#### Scenario: Two devices at once
- **WHEN** the Mac keeps one copy and a phone keeps another copy of the same duplicate at the same time
- **THEN** one of them is done, the other is refused with "Duplicates have changed. Check the list and try again.", and one copy stays in its folder

### Requirement: A move never replaces a file unasked
A move SHALL replace a file only if the user chose to overwrite it. This SHALL also hold for a file that appeared at the target after the app checked for one.

#### Scenario: File appears after the check
- **WHEN** the target was free when the app checked, and a file of that name is there when the move starts
- **THEN** both files stay as they are and the app says "A file with this name has just appeared in the target folder. Try again."

#### Scenario: Numbered name taken after the check
- **WHEN** the user chose to rename, and the numbered name has been taken meanwhile
- **THEN** both files stay as they are and the app says "A file with this name has just appeared in the target folder. Try again."

#### Scenario: Asked on the Mac
- **WHEN** the target folder has a file of that name
- **THEN** a dialog offers "Keep both", "Overwrite" and "Cancel", and nothing is moved until the user chooses

#### Scenario: Asked on the phone
- **WHEN** the same happens on the phone
- **THEN** only "Keep both" and "Cancel" are offered
