# track-intake Specification

## Purpose

Gets digital tracks into the active library's incoming folder: from a Spotify playlist by way of shops, and from audio files already on the Mac.

## Requirements

### Requirement: Load a Spotify playlist
The Get music screen SHALL list the tracks of a public Spotify playlist, in playlist order with artists, title and length, from its pasted link. It SHALL need no Spotify login. The last loaded link SHALL be filled in the next time the app starts.

#### Scenario: Public playlist
- **WHEN** the user pastes `https://open.spotify.com/playlist/37i9dQZF1DX6J5NfMJS675?si=abc` and clicks "Load"
- **THEN** the playlist's name and its tracks are listed

#### Scenario: Other forms of the link
- **WHEN** the user pastes `https://open.spotify.com/intl-de/playlist/<id>` or `spotify:playlist:<id>`
- **THEN** the same playlist is loaded

#### Scenario: Not a playlist link
- **WHEN** the user loads a Spotify album link, a link to another site or other text
- **THEN** the screen says "That is not a Spotify playlist link." and nothing is requested

#### Scenario: Private or deleted playlist
- **WHEN** Spotify does not show the playlist publicly
- **THEN** the screen says "Spotify doesn't show this playlist. Check that it is public."

#### Scenario: Podcast episodes
- **WHEN** the playlist contains podcast episodes
- **THEN** they are left out

#### Scenario: Spotify changed its page
- **WHEN** the page is loaded but its tracks can't be read
- **THEN** the screen says "Could not read the playlist. Spotify may have changed its page; check for a Cratekeeper update."

#### Scenario: Loading fails
- **WHEN** a playlist is listed and loading another one fails
- **THEN** the reason is shown and the listed playlist stays

### Requirement: Say when tracks are missing from the list
Spotify's public page gives at most 100 tracks. The screen SHALL say so whenever the playlist may be longer than the list.

#### Scenario: Playlist with 200 tracks
- **WHEN** a playlist with 200 tracks is loaded
- **THEN** the screen says "Showing the first 100 of 200 tracks. Spotify's public page has no more; put the rest in a second playlist."

#### Scenario: Length unknown
- **WHEN** 100 tracks are listed and the playlist's length can't be read
- **THEN** the screen says "Showing the first 100 tracks. If the playlist is longer, put the rest in a second playlist."

### Requirement: Mark tracks already in the library
A playlist track SHALL be marked "In library" with its folder when the active library has an MP3, or its incoming folder any audio file, with the same title and at least one of the same artists in its tags. Marked tracks SHALL keep all their buttons.

#### Scenario: Sorted track
- **GIVEN** `Techno/2024` has an MP3 tagged "Space 92, Oxia" and "Domino (Space 92 Remix)"
- **WHEN** a playlist with "Domino - Space 92 Remix" by Oxia and Space 92 is loaded
- **THEN** the track shows "In library: Techno/2024"

#### Scenario: Store version of the same track
- **WHEN** the library has "Shanghai (Original Mix)", "Shanghai (Extended Mix)" or "Shanghai (feat. X)" and the playlist has "Shanghai" by the same artist
- **THEN** the track is marked

#### Scenario: Extended version of a remix
- **WHEN** the library has "Domino (Space 92 Extended Remix)" and the playlist has "Domino - Space 92 Remix" by the same artist
- **THEN** the track is marked

#### Scenario: Not in a genre folder
- **WHEN** the only matching MP3 lies directly in the library's folder
- **THEN** the track shows "In library: no genre folder"; if there is another copy in a genre or the incoming folder, that folder is shown instead

#### Scenario: Another remix or artist
- **WHEN** the library has only "Shanghai (Y Remix)" by the same artist, or "Shanghai" by another artist
- **THEN** the track is not marked

#### Scenario: Track arrives while the playlist is listed
- **WHEN** a listed track is added with tags that match
- **THEN** it is marked with the incoming folder's name without loading the playlist again

#### Scenario: Vinyl snippet
- **WHEN** the library has the track only as a vinyl MP3 (`[VINYL 000123-A1] …`)
- **THEN** the track is not marked

### Requirement: Look up missing tracks on Bandcamp
After a playlist is loaded, the app SHALL look up each track that is not in the library on Bandcamp, one after the other, and offer the matching page. A result matches when its title and artist match by the same rule as for the library.

#### Scenario: Found
- **WHEN** Bandcamp has the track by one of its artists
- **THEN** the track gets a "Buy on Bandcamp" button that opens the track's page in the browser

#### Scenario: Only bootlegs or other tracks found
- **WHEN** Bandcamp returns only results with another title or artist
- **THEN** the track shows "Search Bandcamp", which opens Bandcamp's search for it in the browser

#### Scenario: Lookup running
- **WHEN** a track has not been looked up yet
- **THEN** it already shows "Search Bandcamp", the screen shows "Checking Bandcamp… 12 of 40", and all other buttons work

#### Scenario: Bandcamp refuses or is not reachable
- **WHEN** a lookup still fails after retries
- **THEN** the lookups stop, the screen says "Bandcamp check stopped: <reason>" with a "Continue" button, and tracks without a result keep "Search Bandcamp"

#### Scenario: Another playlist is loaded
- **WHEN** the user loads another playlist while lookups run
- **THEN** the remaining lookups of the previous one are dropped

#### Scenario: Artist with an own domain
- **WHEN** the matching page is not on `bandcamp.com`
- **THEN** the button "Search Bandcamp" is shown instead of a direct link

### Requirement: Search a track on Beatport
Every playlist track SHALL have a "Search Beatport" button that opens Beatport's track search for its artists and title in the browser. The app SHALL NOT claim whether Beatport has the track.

#### Scenario: Search
- **WHEN** the user clicks "Search Beatport" on "The Portal" by Charlotte de Witte
- **THEN** the browser opens Beatport's track search for "Charlotte de Witte The Portal"

#### Scenario: Special characters
- **WHEN** the title contains `&`, `#`, `?` or quotes
- **THEN** the search contains them as text

### Requirement: Search a track on Google
Every playlist track SHALL have a "Search Google" button that opens a Google search for its artists and title in the browser, aimed at buying it on Beatport, Bandcamp, Traxsource or Juno Download. The app SHALL NOT read the results.

#### Scenario: Search several shops
- **WHEN** the user clicks "Search Google" on "The Portal" by Charlotte de Witte
- **THEN** the browser opens a Google search for `Charlotte de Witte The Portal buy (beatport OR bandcamp OR traxsource OR junodownload)`

#### Scenario: Characters with a meaning in Google
- **WHEN** artist or title contain quotes, brackets, or a word starting with `-`
- **THEN** they are searched as plain words and exclude nothing

### Requirement: Add audio files from disk
"Add files…" on the Get music screen SHALL copy the audio files the user picks into the active library's incoming folder, without changing them. The originals SHALL stay where they are.

#### Scenario: Purchased files
- **WHEN** the user picks two MP3s in Downloads
- **THEN** identical copies are in the incoming folder and listed on Sort, the originals are still in Downloads and the app says "Added 2 files to 00 New"

#### Scenario: Nothing picked
- **WHEN** the user cancels the dialog
- **THEN** nothing changes

#### Scenario: Name taken
- **WHEN** the incoming folder already has a file with that name
- **THEN** it is unchanged and the copy gets a number (`x (1).mp3`)

#### Scenario: File from the same library
- **WHEN** a picked file is already inside the active library
- **THEN** it is not copied and the app says "x.mp3 is already in this library."

#### Scenario: Some files fail
- **WHEN** one of three files can't be copied, for example because the disk is full or it is not an audio file
- **THEN** the other two are added, no partial copy is listed, and the app says "Added 2 files to 00 New, 1 failed: x.mp3: <reason>"

#### Scenario: Disk not connected
- **WHEN** the library's folder or its incoming folder is gone
- **THEN** nothing is copied or created and the reason is shown

### Requirement: New tracks don't disturb sorting
Tracks added by "Add files…" SHALL appear on Sort without changing which track is selected there or interrupting its playback.

### Requirement: The playlist stays while the app is used
The loaded playlist SHALL stay listed while the user works on other screens of the same library. After a switch to the other library, the link SHALL be filled in, ready to load again.

#### Scenario: Back from Sort
- **WHEN** the user goes to Sort and returns to Get music
- **THEN** the playlist and its Bandcamp and Discogs results with their prices are still there, without new requests to either

### Requirement: Look up missing tracks on vinyl
After a playlist is loaded, the app SHALL look up each track that is not in the library on Discogs, one after the other and independently of the Bandcamp lookups. A vinyl release matches when its tracklist has a track whose title and artist match by the same rule as for the library. Of the matches checked, one with copies for sale SHALL be preferred.

#### Scenario: Found and for sale
- **WHEN** the vinyl "Lux EP" has the track by one of its artists, and Discogs has 12 copies for sale from €8.50
- **THEN** the track shows "Vinyl: Lux EP · from €8.50 worldwide, 12 for sale" and a "Vinyl in Germany" button

#### Scenario: Found but not for sale
- **WHEN** no matching release checked has a copy for sale
- **THEN** the track shows "Vinyl: Lux EP · none for sale" and the "Vinyl in Germany" button

#### Scenario: First pressing sold out
- **WHEN** the first matching release has no copy for sale and the second one has
- **THEN** the second one is shown

#### Scenario: Only other tracks found
- **WHEN** the releases Discogs returns have only another remix, or the title by another artist
- **THEN** no vinyl is shown and the button is "Search Discogs"

#### Scenario: Release no longer on Discogs
- **WHEN** Discogs lists a release in its search but no longer has it
- **THEN** it is skipped and the lookups go on

#### Scenario: Lookup running
- **WHEN** a track has not been looked up yet
- **THEN** it already shows "Search Discogs", the screen shows "Checking Discogs… 12 of 40", and all other buttons work

#### Scenario: Another playlist is loaded
- **WHEN** the user loads another playlist while lookups run
- **THEN** the remaining lookups of the previous one are dropped

### Requirement: Open vinyl offers from Germany
Every playlist track SHALL have a button that opens Discogs' marketplace in the browser, filtered to copies that ship from Germany. The app SHALL NOT claim that there is a copy in Germany or what it costs there.

#### Scenario: Matched release
- **WHEN** the user clicks "Vinyl in Germany"
- **THEN** the browser opens the offers of the shown release, filtered to copies that ship from Germany

#### Scenario: No match
- **WHEN** the user clicks "Search Discogs" on "The Portal" by Charlotte de Witte
- **THEN** the browser opens Discogs' marketplace search for "Charlotte de Witte The Portal", filtered to vinyl that ships from Germany

#### Scenario: Special characters
- **WHEN** the title contains `&`, `#`, `?` or quotes
- **THEN** the search contains them as text

### Requirement: Vinyl lookup needs the Discogs token
The vinyl lookup SHALL use the Discogs token of Add vinyl. Without one, or when Discogs fails, everything else on the screen SHALL keep working.

#### Scenario: No token
- **WHEN** no Discogs token is saved
- **THEN** nothing is requested from Discogs, every track has "Search Discogs", and the screen says "Enter a Discogs token under Add vinyl to see vinyls and their prices."

#### Scenario: Token entered later
- **WHEN** the user saves a token under Add vinyl and returns to Get music with a playlist listed
- **THEN** the note is gone and the lookups start

#### Scenario: Discogs refuses or is not reachable
- **WHEN** a lookup still fails after retries, or the token is rejected
- **THEN** only the vinyl lookups stop, the screen says "Discogs check stopped: <reason>" with a "Continue" button that takes them up at the same track, and the reason never contains the token

### Requirement: Show the price on Bandcamp
A track with a "Buy on Bandcamp" button SHALL show the price on its page, in that page's currency and without conversion.

#### Scenario: Fixed or minimum price
- **WHEN** the track's page asks for 1 British pound
- **THEN** the track shows "MP3: £1.00 on Bandcamp"

#### Scenario: No minimum price
- **WHEN** the page's price is 0
- **THEN** the track shows "MP3: free or name your price on Bandcamp"

#### Scenario: Price can't be read
- **WHEN** the page has no price for the track, for example because it is sold only with the album, or the page can't be read
- **THEN** no price is shown, "Buy on Bandcamp" still opens the page, and the lookups go on
