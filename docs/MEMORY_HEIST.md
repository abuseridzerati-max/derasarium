# Memory Heist case library

## Match rules

Classic, Daily and the standard duel have ten cases. A seeded deal chooses three tabletop photographs, three photographs of people, and four illustrated scenes. Each standard deal includes a pin and a change question. Photo Files deals ten unique photographs. Friends can choose 5, 10, 15 or 20 rounds. Each observation lasts eight seconds, split evenly for a change. The server accepts one answer before its deadline, then shows ten seconds of suspense, including the last case. Only practice can skip.

Accuracy ranks first. Only time on correct answers breaks ties. An exact tie in a knockout plays one additional case, then returns a second tie to the bracket's replay policy. Arcade points shown in practice do not determine payouts.

Competitive photos use a separate server-only bank of 36 details. Each option describes a different photograph in the same group, so the same question and choices can have four different answers. Only the generic photo question type is public before lock. Illustrated pair choices use all four combinations of two alternatives in each position.

Both sockets must advertise the current Memory Heist version before matchmaking can escrow Coins. Older tabs must refresh before joining or taking over play. Each live image arrives padded and encrypted with an independent AES-GCM key. Both sockets acknowledge receipt of the encrypted bytes. The server releases the key as it starts the shared observation clock. A change case waits separately for each four-second image. A reconnect after the clock begins keeps the original deadline. After 25 seconds for the first frame or eight seconds thereafter, the server retransmits the sealed frame once to each connected player whose receipt is missing. The delivery deadline is four seconds after that retry point. If only one player has acknowledged by the deadline, the other loses by disconnect. If neither acknowledges, the match is cancelled. This prevents withholding a single acknowledgement to void a losing match.

The server chooses a private seed and sends both seats the same rendered frame. Rejoining returns only the current phase with its remaining time. Frames are prepared for one round at a time. Failure to render cancels the duel. No database changes are required. Keep the client public artwork in the Render checkout and install the server's native canvas dependency for its target platform.

## Photo credits

These are the unmodified 1062 × 708 versions from NegativeSpace. On 2026-12-24 the individual pages below identified these photos as CC0. See the [publisher's license](https://negativespace.co/license/) and [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/). Each key maps to `packages/client/public/games/memory-heist/case-<key>.jpg`. Credits reflect the source pages. Use people as neutral observation subjects. Do not suggest wrongdoing, endorsement or identity.

| Key | Photographer or contributor | Source |
| --- | --- | --- |
| workbench | EnergePic.com | [Hardware tools](https://negativespace.co/work-hardware-tools/) |
| palette | Sascha Duser | [Art supplies](https://negativespace.co/artist-color-tools/) |
| pasta | Burst | [Pasta ingredients](https://negativespace.co/pasta-ingredients-top/) |
| picnic | Pixabay | [Picnic hamper](https://negativespace.co/picnic-blanket-hamper-utensils/) |
| memo | Artsy Crafty | [Office supplies](https://negativespace.co/office-supplies-notes/) |
| breakfast | Matt Bango | [Breakfast table](https://negativespace.co/breakfast-table-food/) |
| windows | One Idea LLC | [Window cleaners](https://negativespace.co/washing-building-city/) |
| promenade | Matt Moloney | [Women walking](https://negativespace.co/women-walking-city/) |
| peloton | Burst | [Cyclists](https://negativespace.co/cycling-city-street/) |
| project | Kristin Hardwick | [Working together](https://negativespace.co/working-together/) |
| shore | Matt Moloney | [Beach photographer](https://negativespace.co/photographer-beach-photo/) |
| bicycle | Burst | [Bicycle in the park](https://negativespace.co/bicyclist-in-park/) |

## Adding a photo

1. Verify the specific file's license, credit and source. Inspect faces, visible brands and artwork. Reject ambiguous or sensitive material. Check the actual landscape rendition at phone size.
2. Add the photo ID to the shared contract and the deck in `games/memory-heist/photos.ts`. Give each image distinct questions with one defensible answer, three distractors, and a highlight in normalized original-image coordinates. Use prominent objects first, then relationships and finer details.
3. Verify the two deck groups stay balanced. Inspect actual evidence positions after letterboxing, then run the generation, rendering, progress and multiplayer checks. Practice waits only for the current scene, warms one subsequent scene, and retries failed assets automatically. During an outage, hold the full observation window and resume loading on reconnect.
4. Keep the pilot on existing hosting. R2 would add another network dependency without reducing the live server's need to render private observations. Before expanding the library, compare cache hit rate, peak server memory, frame preparation latency and bandwidth on representative mobile connections. Keep public files immutable and versioned. Never prefetch upcoming competitive choices or fetch by answer.
