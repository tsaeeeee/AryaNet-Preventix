// Dedicated Apps Script web app. Set DOCUMENT_ID and TOKEN in Script Properties.
// Create an empty sheet named PreventixCash. Never use the task tracker here.
function doPost(e) {
  const config = PropertiesService.getScriptProperties()
  const p = JSON.parse(e.postData.contents)
  if (!config.getProperty('TOKEN') || config.getProperty('TOKEN') !== p.token ||
      !p.row || p.key !== 'sheets-' + p.row.id || !/^[A-Z0-9-]+$/.test(p.row.id)) throw Error('Rejected')
  const lock = LockService.getScriptLock()
  lock.waitLock(8000)
  try {
    const sheet = SpreadsheetApp.openById(config.getProperty('DOCUMENT_ID')).getSheetByName('PreventixCash')
    if (!sheet.getLastRow()) sheet.appendRow(['Transaction ID','Date','Category','Via','Amount','Reference'])
    if (sheet.getRange('A1').getValue() !== 'Transaction ID') throw Error('Unexpected destination')
    const row = p.row
    const old = sheet.getRange(1,1,sheet.getLastRow(),1).createTextFinder(row.id).matchEntireCell(true).findNext()
    const safe = x => /^[\s]*[=+@-]/.test(x) ? "'" + x : x
    const range = sheet.getRange(old ? old.getRow() : sheet.getLastRow()+1,1,1,6)
    range.setNumberFormats([['@','@','@','@','0','@']])
    range.setValues([[row.id,row.date,safe(row.category),safe(row.via),row.amount,safe(row.reference)]])
    SpreadsheetApp.flush()
    return ContentService.createTextOutput(JSON.stringify({key:p.key})).setMimeType(ContentService.MimeType.JSON)
  } finally { lock.releaseLock() }
}
