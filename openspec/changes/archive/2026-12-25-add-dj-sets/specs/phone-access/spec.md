# Spec Delta

## MODIFIED Requirements

### Requirement: Only files of the two libraries
A phone SHALL reach only audio files listed in the incoming folder, a genre folder or a vinyl draft of the two libraries or in `01 Sets` of Electronic, and only through the actions its screens offer. It SHALL NOT learn where the libraries are on the Mac.

#### Scenario: Path outside the library
- **WHEN** a request names a file outside these folders, through `..`, an absolute path or a link to a file
- **THEN** it is refused with "This track is not in the library." and no file is read or changed

#### Scenario: Linked genre folder
- **WHEN** a genre folder is a link to a folder on another disk
- **THEN** its tracks can be played and changed as on the Mac

#### Scenario: Unknown genre
- **WHEN** a move names a genre that is not a genre folder of the library, such as `../Other`
- **THEN** it is refused with "This genre no longer exists." and no folder is created

#### Scenario: Action kept to the Mac
- **WHEN** a paired phone asks for an export, a backup, another library folder, the Discogs token, a new pairing code or overwriting a file
- **THEN** it is refused and nothing changes

#### Scenario: Draft with a foreign address
- **WHEN** a phone saves a draft with another cover address or record ID than the Mac has
- **THEN** the Mac keeps its own and requests nothing from the sent address

#### Scenario: Set
- **WHEN** a phone asks to play or rate `01 Sets/2024/2024-11-22 einstein.mp3` of Electronic
- **THEN** it is allowed, while moving, trashing or saving the details of that file is refused and nothing changes

#### Scenario: Link in the sets folder
- **WHEN** a path below `01 Sets` leads out of it through `..` or a link
- **THEN** it is refused with "This track is not in the library."
