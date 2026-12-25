# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: The playlist stays while the app is used
The loaded playlist SHALL stay listed while the user works on other screens of the same library. After a switch to the other library, the link SHALL be filled in, ready to load again.

#### Scenario: Back from Sort
- **WHEN** the user goes to Sort and returns to Get music
- **THEN** the playlist and its Bandcamp and Discogs results with their prices are still there, without new requests to either
