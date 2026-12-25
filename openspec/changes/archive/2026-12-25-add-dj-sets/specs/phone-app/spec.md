# Spec Delta

## MODIFIED Requirements

### Requirement: Screens on the phone
The phone SHALL offer Sort, Library, Unrated, Duplicates, Add vinyl, Get music and Sets for both libraries and open with Sort. It SHALL show how many tracks are left to sort, rate and resolve.

#### Scenario: Change the screen
- **WHEN** the user taps "Library" in the bar at the bottom
- **THEN** the Library screen of the shown library opens

#### Scenario: Less used screens
- **WHEN** the user taps "More"
- **THEN** "Duplicates", "Add vinyl", "Get music" and "Sets" are offered

#### Scenario: Switch the library
- **WHEN** the user switches from Electronic to Commercial
- **THEN** the same screen shows Commercial, and the library open on the Mac stays as it is

#### Scenario: Only on the Mac
- **WHEN** the user looks for Vinyls, stickers, exports, backup or Settings on the phone
- **THEN** they are not offered
