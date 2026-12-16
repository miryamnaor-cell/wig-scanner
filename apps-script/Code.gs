/**
 * Wig scanner — Google Apps Script web app.
 *
 * Put this in the "Storage Management" spreadsheet (Extensions > Apps Script) and deploy it as a web app.
 * The wig scanner app sends two kinds of message here:
 *
 *  1. Every wig number that is looked up  ->  one row in the "Scan Log" tab:   A = wig number, B = time.
 *  2. Where a wig was put on display      ->  one row per wig in the "Display Record" tab:
 *                                              A = wig number, B = wall, C = planned wall, D = time.
 *     Sending an empty wall removes the wig's row (for example when it goes into a drawer).
 *  3. A confirmed move  ->  the "סטטוס פאות" rules that the Boost scenario "Webhooks for wigscanner app to update
 *     status" used to apply (this script replaced it on 2026-12-15). See routeOf_ below.
 *  4. A wig that is looked up while Master says it is NOT in the store  ->  a row in the "לבדיקה" tab, an email to
 *     ALERT_EMAILS (once per wig per day), and its wall record is removed.
 *
 * The app reads the reply: anything that does not start with "ok" or "ignored" is sent again later.
 * Also here: cleanDisplayRecord(), run 3 times a day by triggers (installCleanup() creates them, run it once).
 *
 * Only numbers made of digits are accepted; anything else is ignored, so a stray request cannot write
 * anything else into the sheet.
 */

const LOG_SHEET_NAME = 'Scan Log';
const WALL_SHEET_NAME = 'Display Record';

// ---- Confirmed moves --------------------------------------------------------------------------------
// TRIAL (14-15 Dec 2026): moves were applied to a COPY of סטטוס פאות and compared with what Boost did to the real
//        tab (69 moves, 0 differences). Before each move the wig's rows were copied from the real tab first.
// LIVE:  TRIAL = false: moves are applied to the real tab. To go back to Boost: turn the Boost scenario on, set
//        SEND_TO_BOOST = true in the app, and set MOVES_ON = false here.
const REAL_STATUS_NAME = 'סטטוס פאות';
const TRIAL = false;
const MOVES_ON = true;
const MOVE_TARGET = TRIAL ? 'סטטוס פאות - בדיקה' : REAL_STATUS_NAME;
const MOVE_LOG_NAME = 'Move Log';     // one row per confirmed move or wall: what was done and how long it took
const MOVE_LOG_HEADER = ['S/N', 'Tapped at', 'Done at', 'Action', 'Was', 'Drawer', 'Route', 'Result', 'Took (ms)', 'Mode',
                         'Wall', 'Planned wall', 'Planned drawer'];
const WALL_ONLY_ACTION = 'קיר בלבד';

// ---- Wigs looked up while Master says they are not in the store -------------------------------------
const CHECK_SHEET_NAME = 'לבדיקה';
// Emails switched off on 2026-12-16 (the לבדיקה tab is enough). Set to true to send them again.
const SEND_EMAILS = false;
const ALERT_EMAILS = ['nadinecohen@wigbox.co.il', 'miryamnaor@wigbox.co.il'];
const APP_URL = 'https://wigbox.github.io/wig-scanner/';
const TIME_ZONE = 'Asia/Jerusalem';

function doPost(e) {
  const lock = LockService.getScriptLock();     // two messages at the same moment must not overwrite each other
  lock.waitLock(30000);
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    let data = {};
    try { data = JSON.parse(raw); } catch (err) { return reply_('ignored: not json'); }

    if (data.type === 'wall') return recordWall_(data);
    if (data.type === 'move') return MOVES_ON ? applyMove_(data) : reply_('ignored: moves are off');
    if (data.type === 'flag') return flagWig_(data);

    const wig = String(data.wig_id || '').trim();
    if (!/^\d{1,8}$/.test(wig)) return reply_('ignored: not a wig number');

    // Use the time the phone says the scan happened (it may be sent later if there was no signal)
    let when = new Date(data.timestamp);
    if (isNaN(when.getTime())) when = new Date();

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(LOG_SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(LOG_SHEET_NAME);
      sheet.appendRow(['S/N', 'Scanned at']);
      sheet.setFrozenRows(1);
      sheet.getRange('B:B').setNumberFormat('dd/MM/yyyy HH:mm:ss');
    }
    sheet.appendRow([Number(wig), when]);
    return reply_('ok');
  } finally {
    lock.releaseLock();
  }
}

// One row per wig: where it was put on display. Called with the lock already held.
function recordWall_(data) {
  const wig = String(data.wig || '').trim();
  if (!/^\d{1,8}$/.test(wig)) return reply_('ignored: not a wig number');
  const wall = String(data.wall == null ? '' : data.wall).trim();
  const planned = String(data.planned == null ? '' : data.planned).trim();
  if (wall !== '' && !/^\d{1,2}$/.test(wall)) return reply_('ignored: not a wall number');
  if (planned !== '' && !/^\d{1,2}$/.test(planned)) return reply_('ignored: not a wall number');

  let when = new Date(data.timestamp);
  if (isNaN(when.getTime())) when = new Date();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(WALL_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(WALL_SHEET_NAME);
    sheet.appendRow(['S/N', 'Wall', 'Planned wall', 'Updated at']);
    sheet.setFrozenRows(1);
    sheet.getRange('D:D').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }

  // Find the wig's row, if it has one
  let row = 0;
  const last = sheet.getLastRow();
  if (last > 1) {
    const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === wig) { row = i + 2; break; }
    }
  }

  if (wall === '') {                              // clear
    if (row) sheet.deleteRow(row);
    return reply_('ok: cleared');
  }
  const values = [Number(wall), planned === '' ? '' : Number(planned), when];
  if (row) sheet.getRange(row, 2, 1, 3).setValues([values]);
  else sheet.appendRow([Number(wig)].concat(values));
  // A wall recorded on its own ("returned to wall N" / "returned to another wall"), not as part of a move, also goes
  // into the Move Log, so the log has every place a wig was put. (Walls sent with a move are logged with the move.)
  if (data.wall_only) logMove_(ss, [Number(wig), when, new Date(), WALL_ONLY_ACTION, '', '', '', 'wall recorded', 0, TRIAL ? 'trial' : 'live', wall, planned, '']);
  return reply_('ok');
}

// The five Boost routes, by the exact words the app sends (do not reword them in the app):
//   1. באחסון + העברה לתצוגה / להעביר לתצוגה   storage -> display      delete the wig's rows
//   2. בתצוגה + להעביר לאחסון                   display -> drawer       add a row (A wig, B מגירה, C drawer)
//   3. מחיקת סטטוס חפיפה                         clear wash status       delete the wig's rows
//   4. בחפיפה + העברה לתצוגה                     wash -> display         delete the wig's rows
//   5. בחפיפה + העברה לאחסון, or עדכון מגירה     wash -> drawer / fix    set B מגירה, C drawer on the wig's rows (none: nothing)
// Differences from Boost, on purpose: route 2 updates the wig's row if it already has one instead of adding a second
// one, and a wig with more than one row is left with one. Full Inventory reads the LAST row of a wig, so what it
// shows is the same either way.
function routeOf_(action, loc) {
  if (loc === 'באחסון' && (action === 'העברה לתצוגה' || action === 'להעביר לתצוגה')) return 1;
  if (loc === 'בתצוגה' && action === 'להעביר לאחסון') return 2;
  if (action === 'מחיקת סטטוס חפיפה') return 3;
  if (loc === 'בחפיפה' && action === 'העברה לתצוגה') return 4;
  if ((loc === 'בחפיפה' && action === 'העברה לאחסון') || action === 'עדכון מגירה') return 5;
  return 0;
}

// Called with the lock held.
function applyMove_(data) {
  const started = Date.now();
  const wig = String(data.wig_id || '').trim();
  if (!/^\d{1,8}$/.test(wig)) return reply_('ignored: not a wig number');
  const action = String(data.action || '').trim();
  const loc = String(data.current_location || '').trim();
  const drawer = String(data.actual_drawer || '').trim();      // as sent (the app sends it in capitals), like Boost
  const route = routeOf_(action, loc);
  let when = new Date(data.timestamp);
  if (isNaN(when.getTime())) when = new Date();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const target = statusSheet_(ss, MOVE_TARGET);
  let result = 'no route';
  if (route) {
    if (TRIAL) copyWigRows_(ss.getSheetByName(REAL_STATUS_NAME), target, wig);
    const rows = rowsOf_(target, wig);                      // row numbers, top to bottom
    if (route === 1 || route === 3 || route === 4) {
      for (let i = rows.length - 1; i >= 0; i--) target.deleteRow(rows[i]);
      result = rows.length ? 'deleted ' + rows.length : 'not found';
    } else if (route === 2 || route === 5) {
      if (route === 5 && !rows.length) result = 'not found';
      else if (!rows.length) { target.appendRow([Number(wig), 'מגירה', drawer]); result = 'added'; }
      else {
        for (let i = rows.length - 1; i >= 1; i--) target.deleteRow(rows[i]);   // keep the first row only
        target.getRange(rows[0], 2, 1, 2).setValues([['מגירה', drawer]]);
        result = rows.length > 1 ? 'updated (' + (rows.length - 1) + ' extra removed)' : 'updated';
      }
    }
  }
  const wallOf = v => String(v == null ? '' : v).trim().slice(0, 4);
  logMove_(ss, [Number(wig), when, new Date(), action, loc, drawer, route || '', result, Date.now() - started, TRIAL ? 'trial' : 'live',
                wallOf(data.actual_wall), wallOf(data.planned_wall), String(data.planned_drawer || '').trim().slice(0, 10)]);
  return reply_('ok: ' + result);
}

function statusSheet_(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, 2).setValues([['S/N', 'Location']]);
    if (name !== REAL_STATUS_NAME) {                        // a fresh copy of the real tab to start from
      const real = ss.getSheetByName(REAL_STATUS_NAME);
      const last = real.getLastRow();
      if (last > 1) sheet.getRange(2, 1, last - 1, 3).setValues(real.getRange(2, 1, last - 1, 3).getValues());
    }
  }
  return sheet;
}

function rowsOf_(sheet, wig) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  const out = [];
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]).trim() === wig) out.push(i + 2);
  return out;
}

// TRIAL only: make the copy hold exactly the real tab's rows for this wig
function copyWigRows_(real, copy, wig) {
  const mine = rowsOf_(copy, wig);
  for (let i = mine.length - 1; i >= 0; i--) copy.deleteRow(mine[i]);
  rowsOf_(real, wig).forEach(r => copy.appendRow(real.getRange(r, 1, 1, 3).getValues()[0]));
}

function logMove_(ss, row) {
  let sheet = ss.getSheetByName(MOVE_LOG_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(MOVE_LOG_NAME);
    sheet.appendRow(MOVE_LOG_HEADER);
    sheet.setFrozenRows(1);
    sheet.getRange('B:C').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  } else if (sheet.getLastColumn() < MOVE_LOG_HEADER.length) {
    // The tab was made before the wall columns existed: add their titles
    sheet.getRange(1, 1, 1, MOVE_LOG_HEADER.length).setValues([MOVE_LOG_HEADER]);
  }
  sheet.appendRow(row);
}

// Where a wig was last put, from its last row in the Move Log ('' if it has none). The place staff confirmed, so a
// move is used even when the sheet had nothing to change.
function lastPlaceFromLog_(ss, wig) {
  const sheet = ss.getSheetByName(MOVE_LOG_NAME);
  if (!sheet || sheet.getLastRow() < 2) return '';
  const n = Math.min(MOVE_LOG_HEADER.length, sheet.getLastColumn());
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, n).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (String(r[0]).trim() !== wig) continue;
    const place = placeOfLogRow_(r);
    if (place) return place;
  }
  return '';
}
function placeOfLogRow_(r) {
  const action = String(r[3]).trim(), drawer = String(r[5]).trim(), route = String(r[6]).trim(), wall = String(r[10] || '').trim();
  if (action === WALL_ONLY_ACTION) return wall ? 'קיר ' + wall : '';
  if (route === '2' || route === '5') return drawer ? 'אחסון ' + drawer : 'אחסון';
  if (route === '1' || route === '3' || route === '4') return wall ? 'תצוגה, קיר ' + wall : 'תצוגה';
  return '';
}

// A wig that was looked up while Master says it is not in the store. Called with the lock held.
// data: wig_id, status (as in Master), method (how the number was entered), last_place, timestamp
function flagWig_(data) {
  const wig = String(data.wig_id || '').trim();
  if (!/^\d{1,8}$/.test(wig)) return reply_('ignored: not a wig number');
  const status = String(data.status || '').slice(0, 40);
  const method = String(data.method || '').slice(0, 40);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // The app sends the place it knows (drawer / wash / wall); if it knows none, the Move Log may
  const lastPlace = String(data.last_place || '').slice(0, 60) || lastPlaceFromLog_(ss, wig);
  let when = new Date(data.timestamp);
  if (isNaN(when.getTime())) when = new Date();
  const day = Utilities.formatDate(when, TIME_ZONE, 'yyyy-MM-dd');

  removeWall_(ss, wig);                                   // it is not on display any more as far as the plan goes

  let sheet = ss.getSheetByName(CHECK_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CHECK_SHEET_NAME);
    sheet.appendRow(['S/N', 'Scanned at', 'Status in Master', 'How entered', 'Last recorded place', 'Day']);
    sheet.setFrozenRows(1);
    sheet.getRange('B:B').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
  // Once per wig per day
  const last = sheet.getLastRow();
  if (last > 1) {
    const rows = sheet.getRange(Math.max(2, last - 499), 1, Math.min(500, last - 1), 6).getValues();
    // Compare by the scan time (column B): Sheets turns the text in the Day column into a date value
    const dayOf = v => { const d = v instanceof Date ? v : new Date(v); return isNaN(d.getTime()) ? String(v) : Utilities.formatDate(d, TIME_ZONE, 'yyyy-MM-dd'); };
    if (rows.some(r => String(r[0]).trim() === wig && dayOf(r[1]) === day)) return reply_('ok: already flagged today');
  }
  const time = Utilities.formatDate(when, TIME_ZONE, 'dd/MM/yyyy HH:mm');
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  if (SEND_EMAILS) MailApp.sendEmail({
    to: ALERT_EMAILS.join(','),
    subject: 'פאה ' + wig + ' נסרקה בחנות אבל רשומה כ-' + status,
    htmlBody: '<div dir="rtl" style="text-align:right;font-family:Arial,sans-serif;font-size:15px;">' +
      '<p>פאה <b>' + esc(wig) + '</b> נסרקה בחנות, אבל במלאי (Master) היא רשומה כ-<b>' + esc(status) + '</b>.</p>' +
      '<p>זמן: ' + esc(time) + '<br>איך הוזן המספר: ' + esc(method || 'לא ידוע') + '</p>' +
      (/הוקלד/.test(method) ? '<p>המספר הוקלד, ייתכן שזו טעות הקלדה.</p>' : '') +
      '<p><a href="' + APP_URL + '?id=' + esc(wig) + '">לפתוח את הפאה באפליקציה</a></p></div>'
  });
  // Written after the email, so if the email fails the app sends the message again and the email is not lost
  sheet.appendRow([Number(wig), when, status, method, lastPlace, day]);
  return reply_('ok: flagged');
}

function removeWall_(ss, wig) {
  const sheet = ss.getSheetByName(WALL_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  let n = 0;
  for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).trim() === wig) { sheet.deleteRow(i + 2); n++; }
  return n;
}

// Run by the triggers: remove the wall record of every wig that Full Inventory says is "Not In Store"
// (any Master status other than In Stock, Consignment or Inventory Reserved).
function cleanDisplayRecord() {
  const lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const wall = ss.getSheetByName(WALL_SHEET_NAME);
    if (!wall || wall.getLastRow() < 2) return 0;
    const inv = ss.getSheetByName('Full Inventory');
    const data = inv.getRange(2, 1, inv.getLastRow() - 1, 3).getValues();   // A S/N, B status, C location
    const out = new Set();
    data.forEach(r => { if (String(r[2]).trim() === 'Not In Store') out.add(String(r[0]).trim()); });
    const ids = wall.getRange(2, 1, wall.getLastRow() - 1, 1).getValues();
    let n = 0;
    for (let i = ids.length - 1; i >= 0; i--) if (out.has(String(ids[i][0]).trim())) { wall.deleteRow(i + 2); n++; }
    console.log('cleanDisplayRecord: removed ' + n);
    return n;
  } finally {
    lock.releaseLock();
  }
}

// Run this ONCE by hand: cleanDisplayRecord then runs every day around 8:00, 13:00 and 19:00 (Israel time;
// Google runs it some time within that hour). Running it again replaces the triggers, it does not add more.
function installCleanup() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'cleanDisplayRecord') ScriptApp.deleteTrigger(t); });
  [8, 13, 19].forEach(h => ScriptApp.newTrigger('cleanDisplayRecord').timeBased().everyDays(1).atHour(h).inTimezone(TIME_ZONE).create());
  return cleanDisplayRecord();
}

// Opening the web address in a browser shows this, which is a quick way to check the deployment is live
// and which version is deployed.
function doGet() {
  return reply_('Wig scan log is running · display record v1 · moves ' + (!MOVES_ON ? 'off' : TRIAL ? 'trial' : 'live') + ' v2 · alerts v4' + (SEND_EMAILS ? '' : ' (no email)'));
}

function reply_(text) {
  return ContentService.createTextOutput(text);
}

// Run this once by hand to create the two tabs straight away
// (otherwise each tab is created by the first message that needs it)
function makeLogTab() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(LOG_SHEET_NAME)) {
    const sheet = ss.insertSheet(LOG_SHEET_NAME);
    sheet.appendRow(['S/N', 'Scanned at']);
    sheet.setFrozenRows(1);
    sheet.getRange('B:B').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
  if (!ss.getSheetByName(WALL_SHEET_NAME)) {
    const sheet = ss.insertSheet(WALL_SHEET_NAME);
    sheet.appendRow(['S/N', 'Wall', 'Planned wall', 'Updated at']);
    sheet.setFrozenRows(1);
    sheet.getRange('D:D').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
}
