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
 *  3. A confirmed move (the same message the app sends to Boost)  ->  the "סטטוס פאות" rules of the Boost scenario
 *     "Webhooks for wigscanner app to update status", done here instead of in Boost. See MOVE_TARGET below.
 *
 * Only numbers made of digits are accepted; anything else is ignored, so a stray request cannot write
 * anything else into the sheet.
 */

const LOG_SHEET_NAME = 'Scan Log';
const WALL_SHEET_NAME = 'Display Record';

// ---- Confirmed moves --------------------------------------------------------------------------------
// TRIAL: moves are applied to a COPY of סטטוס פאות, so they can be compared with what Boost does to the real tab.
//        Before each move the wig's rows are copied from the real tab, then the move is applied, so the copy shows
//        exactly what this script would have made of the real tab (and it does not matter whether Boost was first).
// LIVE:  set MOVE_TARGET to REAL_STATUS_NAME (and TRIAL to false), deploy a new version, and turn the Boost scenario off.
const REAL_STATUS_NAME = 'סטטוס פאות';
const TRIAL = true;
const MOVE_TARGET = TRIAL ? 'סטטוס פאות - בדיקה' : REAL_STATUS_NAME;
const MOVE_LOG_NAME = 'Move Log';     // one row per confirmed move: what was done and how long it took

function doPost(e) {
  const lock = LockService.getScriptLock();     // two messages at the same moment must not overwrite each other
  lock.waitLock(30000);
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    let data = {};
    try { data = JSON.parse(raw); } catch (err) { return reply_('ignored: not json'); }

    if (data.type === 'wall') return recordWall_(data);
    if (data.type === 'move') return applyMove_(data);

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
  logMove_(ss, [Number(wig), when, new Date(), action, loc, drawer, route || '', result, Date.now() - started, TRIAL ? 'trial' : 'live']);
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
    sheet.appendRow(['S/N', 'Tapped at', 'Done at', 'Action', 'Was', 'Drawer', 'Route', 'Result', 'Took (ms)', 'Mode']);
    sheet.setFrozenRows(1);
    sheet.getRange('B:C').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
  sheet.appendRow(row);
}

// Opening the web address in a browser shows this, which is a quick way to check the deployment is live
// and which version is deployed.
function doGet() {
  return reply_('Wig scan log is running · display record v1 · moves ' + (TRIAL ? 'trial' : 'live') + ' v1');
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
