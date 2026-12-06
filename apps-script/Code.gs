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
 *
 * Only numbers made of digits are accepted; anything else is ignored, so a stray request cannot write
 * anything else into the sheet.
 */

const LOG_SHEET_NAME = 'Scan Log';
const WALL_SHEET_NAME = 'Display Record';

function doPost(e) {
  const lock = LockService.getScriptLock();     // two messages at the same moment must not overwrite each other
  lock.waitLock(15000);
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    let data = {};
    try { data = JSON.parse(raw); } catch (err) { return reply_('ignored: not json'); }

    if (data.type === 'wall') return recordWall_(data);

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

// Opening the web address in a browser shows this, which is a quick way to check the deployment is live
// and which version is deployed.
function doGet() {
  return reply_('Wig scan log is running · display record v1');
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
