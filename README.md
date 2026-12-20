# סורק פאות — Wig Scanner

A single-page mobile web app (`index.html`, Hebrew / RTL) for the Wigbox team. Look up a wig by number or by scanning its barcode with the phone camera. The app shows where the wig is, whether it needs to move, and lets you confirm the move, including which drawer it was really put in.

No backend and no build step. It is one HTML file that reads a Google Sheet live.

**Repo:** https://github.com/wigbox/wig-scanner
**Live app:** https://wigbox.github.io/wig-scanner/

## What it does

1. **Look up a wig** by typing its number, scanning the barcode (📷 button), or opening `…/?id=12345`.
2. **Shows the result** as a colour-coded card:

| Card | Meaning |
|---|---|
| 🟢 No change | In stock on display, nothing pending |
| 🔵 In storage | Currently in a drawer, nothing pending. Shows which drawer if it was placed with this app |
| ⚪ In wash | Currently in חפיפה |
| 🟠 Action needed | Wig is on the "to drawer" or "to display" list |
| 🔴 Left inventory | Sold, personal use, barter, returned, missing, damaged, or **any other status** (Other, Cancelled, Never Made, empty) |
| 🟣 On order | Ordered, reserved, wish list or fix-return |
| ❌ Not found | Wig number is not in Full Inventory |

3. **Confirm a move.** Tapping a confirm button sends the move to an automation in Boost.space (Integrator) via a webhook. Everything after that is done by the automation, not by this app.

### Moving a wig to a drawer

The list says which drawer (e.g. `A2`). The card shows **"הנחתי במגירה A2"**. One tap if it went there.

If it was put somewhere else, tap **"הונחה במגירה אחרת"**, type the drawer (a letter A–F and a number 1–9, for example `A3`, upper or lower case) and confirm. A code that isn't a real drawer is rejected and the confirm button stays disabled. The webhook then carries both drawers:

| Webhook field | Example | Meaning |
|---|---|---|
| `planned_drawer` | `A2` | The drawer the list asked for |
| `actual_drawer` | `A3` | The drawer it was really put in (same as planned when it went where asked) |
| `drawer_changed` | `true` | `true` only when they differ |

**Display places.** Wigs that belong on display have a wall number and a wall section name in `Ideal Display List` (one section name per wall; nothing finer than that). The app shows it as "אמורה להיות בתצוגה: קיר 7 — Brown HL Wavy 12-14\"" on a wig's card, as "להעביר לתצוגה — קיר 7" on a move to display, and in the confirmation after the move. If that tab cannot be read the cards just show no wall. (A few wigs show "קיר 0": that is what the tab says for the Ponyclip section.)

**Where to put it back.** A wig that is on neither move list is in its right place, and the card says where that is in a large box "להחזיר למקום": the drawer (where it was placed, else the planned drawer) for a wig in storage, or the wall and its section name for a wig on display. The plan rows that would point somewhere else (a wall for a wig in a drawer) are hidden on those cards.

**Where a wig was actually put on display.** A move to display shows "✓ הנחתי בקיר N" (one tap, the planned wall) and "הונחה בקיר אחר" (type a wall number; it must be a wall that exists in `Ideal Display List`, and not the planned one). The wall is sent to Boost (`planned_wall`, `actual_wall`, `wall_changed`; Boost ignores them) and to the Apps Script, which keeps one row per wig in the **`Display Record`** tab (A = S/N, B = wall, C = planned wall, D = time). The app uses the tab only when its header row is "S/N, Wall" (asking for a tab that does not exist returns the first tab instead). The app reads that tab by name and shows "מקום בפועל: קיר 5" on a wig that is on display, with a warning if it differs from the plan. A move into a drawer removes the wig's row. The record is only as good as the moves that were scanned: a wig moved without scanning keeps its old record. It is not stored in `סטטוס פאות` on purpose: a displayed wig would then have a row there, and a later move into a drawer would add a second row. On a displayed wig in its right place, the "להחזיר למקום" box always shows the **planned** wall. If the record says another wall, a row "מקום בפועל: קיר 5 ⚠ לא בקיר המתוכנן" is shown and the main button becomes "✓ החזרתי לקיר N" (records the planned wall). "הוחזרה לקיר אחר" records a typed wall. These only write to `Display Record` (the wig stays on display, so nothing is sent to Boost).

**Coming out of wash.** The card says what is expected. The card says where the plan sends it: a drawer in `Ideal Bin List` shows "אחרי החפיפה: להעביר למגירה X" (one tap, or type the drawer it really went to); a wall in `Ideal Display List` shows "אחרי החפיפה: להעביר לתצוגה — קיר N" (with a second option to type a drawer instead); a wig that is in neither shows "אחרי החפיפה: אין מקום מתוכנן" with both choices equal.

**Correcting a drawer.** On the "in storage, no change" card, **"הפאה במגירה אחרת — עדכני מגירה"** lets you type the drawer the wig is really in (for example after it was put in the wrong one). It sends `action` = `עדכון מגירה` with `current_location` = `באחסון`, and the Boost scenario's "update row" route accepts that word and rewrites column C. If the wig has no row in `סטטוס פאות`, nothing is updated.

Other moves into storage (a wig on display, or coming out of wash, with no drawer on the list) also ask which drawer. The box is required, `planned_drawer` is empty and `actual_drawer` holds the choice. Moves to display do not ask for a drawer.

The existing fields (`wig_id`, `action`, `zoho_status`, `description`, `location`, `current_location`, `timestamp`) are unchanged.

Which drawers exist is defined in the **`Bin Range`** tab, so a change to the layout needs no code: `A3:B4` hold "Starting Letter" and "Ending Letter", `A5:B6` hold "Starting Number" and "Ending Number" (today A–F and 1–9). Every drawer inside the range is valid, used or not. Optionally, a row labelled "Excluded bins" in `A7:B40` can list, comma separated, drawers inside the range that do not exist. A typed drawer outside the range, or excluded, is rejected, and the hint under the box (for example "A3, C5, F9") is made from the range. Keep the four range cells where they are: the tab is read block by block (a Google limit: the sheet endpoint guesses one type per column, so letters and numbers cannot be read together). If the tab cannot be read, the last good values are used. While the sheet is still being migrated to new names, names that still appear in the sheet (Bin List, the two lists, recorded placements) are accepted too; set `ACCEPT_NAMES_FOUND_IN_SHEET` to `false` in `index.html` once everything uses the new names.

On "in storage, no change" cards the app also shows the drawer the wig **should** be in (from `Bin List`) and, when known, the drawer it was placed in. If they differ, the card says so.

## Data source

Google Sheet **"Storage Management"** (ID `1cexgD9BIzu-zX51FFQCuyJ-IlY0O7DlKSVjD3gXXSYw`). The app only reads it. Each tab is fetched as CSV through Google's `gviz/tq` endpoint on every lookup, with no caching.

| Tab | gid | Columns used | Used for |
|---|---|---|---|
| `Full Inventory` | 210643961 | A = S/N, B = Status, C = Location (`DISPLAY` / `STORAGE` / `Not In Store`) | Does the wig exist, its status, and whether it is on display or in storage |
| `סטטוס פאות` | 2057793530 | A = S/N, B = `מגירה` / `חפיפה`, C = drawer it was placed in | Wash status, and the drawer a wig was placed in |
| `למגירה` | 0 | A = S/N, B = action, C = drawer to move to, D = wig code, E = drawer group | Wigs pending a move **to a drawer** |
| `לתצוגה` | 1 | A = S/N, B = action, C = drawer it is in now, D = wig code, E = drawer group | Wigs pending a move **to display** |
| `Ideal Bin List` (was `Bin List`) | 759975009 | A = drawer (bin), B = S/N | The drawer each wig should be in |
| `Ideal Display List` | 1672461510 | A = wall #, B = S/N, D = wall section | The wall (and section name) each wig should be on, when it belongs on display |
| `Bin Range` | 1037017030 | A3:B6, see above | Which drawers exist (starting/ending letter and number) |

Status mapping (not case-sensitive):

- **In stock:** `In Stock`, `Consignment`
- **On order:** `Ordered`, `Order Reserved`, `Inventory Reserved`, `Wish List`, `Fix-Return`
- **Left inventory:** `Sold`, `Personal Use`, `Barter`, `Returned`, `Missing`, `Damaged`, and everything else

### Lookup order

1. Find the wig in `Full Inventory`. If it isn't there, show "not found".
2. If its status is not in stock, show that status and stop. If it is also in חפיפה, offer to clear the wash status.
3. Current location: wash (from `סטטוס פאות`) wins, otherwise `Full Inventory` (`STORAGE` = in a drawer, otherwise display).
4. Check `לתצוגה`, then `למגירה`. A match means "action needed" with a confirm button.
5. If neither list has it, show the current location with optional move buttons.

## What the Boost automation does with a confirmed move

(Handled in Boost, described here so it is written down in one place.)

- **Moved to a drawer:** the wig's row in `סטטוס פאות` becomes `מגירה`, with `actual_drawer` (the drawer it was really put in, even when it matches the plan) in column C. The planned drawer is not stored: the app reads it live from `Bin List`, and Boost's run history keeps `planned_drawer` and `drawer_changed`.
- **Moved to wash:** the row becomes `חפיפה`, with column C emptied.
- **Moved to display:** the wig's row is removed from `סטטוס פאות`, including any drawer information.

## Scan log

**Confirmed moves are applied by the Apps Script (since 2026-12-15).** Every confirmation is queued for the Apps Script (`type: "move"`, the same fields the Boost message had); the app no longer calls Boost (`SEND_TO_BOOST = false`). The script has the same five rules as the old Boost scenario (`routeOf_` in `apps-script/Code.gs`), with two deliberate differences: a move into a drawer updates the wig's row if it has one instead of adding a second row, and a wig with several rows is left with one. Full Inventory reads a wig's last row, so it shows the same either way. A trial on 14–15 Dec (script on a copy tab, Boost on the real tab) gave the same result for all 64 wigs moved. Each move adds a row to **`Move Log`**. To go back to Boost: turn the scenario "Webhooks for wigscanner app to update status" on, set `SEND_TO_BOOST = true`, and `MOVES_ON = false` in the script.

**The queue reads the script's reply.** A message leaves the phone's queue only when the script answers `ok…` or `ignored…`; otherwise it is tried again (every minute, and on every new scan). After 30 failed tries it is set aside on the phone (`wigScanFailed` in localStorage) so it does not hold up the rest.

**Wigs scanned while Master says they are not in the store.** Any status other than In Stock, Consignment or Inventory Reserved: the card shows where the wig was last recorded (drawer, wash or wall), small, and the app sends `type: "flag"` (status, how the number was entered: סורק ברקוד / הוקלד / מצלמה / קישור, last place). The script adds a row to the **`לבדיקה`** tab, emails `ALERT_EMAILS` (once per wig per day), and removes the wig's wall record. What sales staff should do with such a wig is still open.

**Wall records of wigs that left the store.** `cleanDisplayRecord()` removes Display Record rows of wigs whose Full Inventory location is "Not In Store"; `installCleanup()` (run once by hand) makes it run daily around 8:00, 13:00 and 19:00.

Every wig number that is looked up (typed or scanned, found or not) is added as a row to the **`Scan Log`** tab of the Storage Management sheet (A = wig number, B = time). It is meant for cross-checking a stocktake: `=UNIQUE(A:A)` gives the wigs scanned.

- (The same Apps Script also keeps the `Display Record` tab, see "Where a wig was actually put on display". After changing `Code.gs`, deploy a new version of the existing deployment; opening the web address shows the version, for example "display record v1".)
- It is done by a small Google Apps Script web app, `apps-script/Code.gs`, installed in the Storage Management spreadsheet (Extensions → Apps Script → Deploy → Web app, run as the owner, access "Anyone"). The script only accepts a number made of digits.
- The web app's address goes in the `LOG_URL` constant at the top of the `<script>` block in `index.html`. If `LOG_URL` is empty, logging is off.
- Scans are first put in a queue in the phone's browser and removed only after they were sent. A scan made without signal is sent when the connection comes back, so it is not lost. (If the browser's storage is cleared before that, the waiting scans are lost.)
- The app cannot read the script's reply, so "sent" means the request left the phone. To check the script itself, open its web address in a browser: it should say "Wig scan log is running".
- Boost is not involved. Logging cannot affect the wig moves.
- **The tab can be hidden** (right-click the tab → Hide sheet). The script still writes to it. To see it again: View → Hidden sheets. **Do not rename or delete it:** the script finds it by the name `Scan Log`, and if it is missing it creates a new empty one, so the old rows would stop being updated.
- **Setting it up again** (for example in another spreadsheet): open the spreadsheet → Extensions → Apps Script, paste `apps-script/Code.gs`, then Deploy → New deployment → type "Web app", Execute as **Me**, Who has access **Anyone**. Authorize it with your Google account (Google warns the script is unverified, which is normal for your own script: Advanced → Go to project → Allow). Copy the web app address (it ends in `/exec`) into `LOG_URL` in `index.html`. Optionally run `makeLogTab` once from the editor to create the tab straight away.
- **Changing the script later:** use Deploy → Manage deployments → edit the existing deployment → New version. The address stays the same. A brand-new deployment gets a new address, and `LOG_URL` would have to be updated.
- **The address is public**, like the Boost webhook. The script only accepts a number made of digits, so a stray request cannot write anything else.

## The wig number box stays selected (store scanners)

The Urovo devices in the store send a scanned number only into a box that is selected. So the wig number box is kept
selected all the time with the on-screen keyboard off (`inputmode="none"`); tapping the box turns the keyboard on for
typing by hand, and it goes off again after the lookup. It gives way to the drawer and wall boxes and to the camera
screen, and comes back after them. A number that arrives whole within 0.4 seconds is looked up without Enter;
typing by hand still waits for Enter or the button. Key-by-key scanners also work when nothing is selected.

## Setup requirements

- **The sheet must be shared as "Anyone with the link → Viewer."** The app fetches it anonymously from the browser.
- **Camera scanning needs HTTPS.** GitHub Pages works. Plain `http://` will not get camera permission.
- Barcode scanning uses [html5-qrcode](https://github.com/mebjas/html5-qrcode), loaded from jsDelivr, with the [barcode-detector](https://github.com/Sec-ant/barcode-detector) script (zxing-cpp) as the reader on phones that have no built-in one, such as iPhones. Only Code 128 barcodes are read (the type on the Wigbox tags). The scanned value is reduced to digits, so the barcode must encode the wig number.
- The webhook URL is the `WEBHOOK` constant at the top of the `<script>` block.

## Keeping it working

The app depends on the sheet's exact structure, and **it breaks silently if the sheet changes**:

- Columns are read **by position, not by header name.** Inserting or deleting a column shifts the results.
- Tabs are referenced **by gid, not by name.** Deleting and recreating a tab gives it a new gid. The gid is the number in the URL after `gid=`.
- If a tab can't be loaded, the error card names the failing tab and links to its raw CSV for debugging.

## Known issues

Problems that happened, newest first, so the next person knows what was seen and what was done.

| Date | Problem | Cause | Fix |
|---|---|---|---|
| 2026-12-16 | On the store's Android device with a built-in barcode scanner, a scan did nothing unless staff first tapped the wig number box; and even then it did not always search until they tapped the search button. | The scanner types the number like a keyboard, so it reached the app only when the box was selected. The app also searched only when Enter came after the number. | The box now stays selected with the on-screen keyboard off, so the scanner can always type into it, and the app searches by itself. It tells a scanner from a person by speed: a scanner types each digit within 60 ms; slower key presses outside the box are ignored. In the box, a whole number arriving within 0.4 seconds also searches without Enter; typing by hand still waits for Enter or the button. Not while the camera scan is open, and not while another box (drawer, wall) is selected. Tested on a computer with a simulated scanner and hand typing; not yet on the device. |
| 2026-12-15 (later) | After the first fix, an iPhone still did not read the barcode (screen recording sent by staff). | The iPhone was set to Hebrew, so its cameras have Hebrew names ("מצלמה אולטרה רחבה אחורית"). The app recognised only English names, picked the ultra-wide camera, which cannot focus close, and remembered it. Also, the reader inside html5-qrcode could not read the slightly blurred picture: tried on frames from the recording, it read none. | The app understands the Hebrew camera names and puts the main rear camera first, and forgets the camera it had remembered so each phone chooses again. It now uses a stronger reader (zxing-cpp, through the `barcode-detector` script from jsDelivr) where the phone has none built in, and looks only for Code 128, the type on the Wigbox tags. If that reader cannot load, the old one is used. Tested on a computer with the staff's own recording as the camera: read in about 1–2 seconds, every time (before: never). |
| 2026-12-15 | Staff reported that the camera scan usually did not work: the camera opened, but the barcode was not read. | The app looked for a barcode only in a small fixed box (260 × 160) in the middle of the picture, and a barcode is read only when all of it fits inside the box. Held close, its ends were cut off; held farther away, the lines were too thin. The frame drawn on the screen also stretched below the picture, so it did not show where to aim. | The scan box is now 90% of the picture's width, the frame sits on the picture, and phones with a built-in barcode reader (Android Chrome) use it. Tested on a computer with a simulated camera, not yet on a real phone. |

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole app: markup, styles and logic |
