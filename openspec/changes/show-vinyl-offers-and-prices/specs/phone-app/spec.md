# Spec Delta

## ADDED Requirements

### Requirement: Vinyl offers and prices on the phone
Get music on the phone SHALL show the same vinyls and prices as on the Mac. The Mac SHALL do the lookups, and the Discogs token SHALL never reach the phone.

#### Scenario: Offers from Germany
- **WHEN** the user taps "Vinyl in Germany"
- **THEN** the offers open in the phone's browser and the playlist is still loaded on return

#### Scenario: No Discogs token
- **WHEN** no Discogs token is saved on the Mac
- **THEN** the phone says "Enter the Discogs token on the Mac under Add vinyl to see vinyls and their prices." and offers no field for it

#### Scenario: Address that is not on Bandcamp
- **WHEN** a paired phone asks for the price of a page that is not an `https` page on `bandcamp.com`
- **THEN** the Mac refuses and requests nothing
