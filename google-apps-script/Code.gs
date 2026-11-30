/**
 * LRMS Live Sync & Backup Backend — Google Apps Script (Code.gs)
 * ---------------------------------------------------------------
 * How to deploy:
 * 1. Create a new Google Sheet (e.g., "LRMS Live Database").
 * 2. In the Google Sheet, go to: Extensions -> Apps Script.
 * 3. Paste this entire file into Code.gs and Save.
 * 4. Click Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 5. Copy the Web App URL (ends with /exec) and paste it into
 *    LRMS -> Settings / Backup -> Live Sync URL (or DEFAULT_LIVE_SYNC_URL in js/db.js).
 */

// Optional: Leave empty if this script is bound to your Google Sheet (Extensions -> Apps Script).
// If standalone, paste your Google Sheet ID here:
const SPREADSHEET_ID = '';

// Optional: Google Drive folder ID for backups & large attachments (>45KB).
// If empty or inaccessible, a folder named "LRMS_Live_Attachments" will be used/created.
const GDRIVE_FOLDER_ID = '1CFCHkHmntYm1aR1Am0Nc6X--QszvbeD1';

const VALID_STORES = [
  'customers',
  'actions',
  'documents',
  'users',
  'activity_logs',
  'restructures',
  'message_queue',
  'npl_statements'
];

const DELETES_SHEET = '_deletes';
const MAX_CELL_CHARS = 45000;

function getSpreadsheet_() {
  if (SPREADSHEET_ID && SPREADSHEET_ID.trim() !== '') {
    return SpreadsheetApp.openById(SPREADSHEET_ID.trim());
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('No active spreadsheet. Bind this script to a Google Sheet or set SPREADSHEET_ID.');
  }
  return active;
}

function getOrCreateSheet_(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (name === DELETES_SHEET) {
      sheet.appendRow(['store', 'id', 'deletedAt']);
    } else {
      sheet.appendRow(['id', 'updatedAt', 'json']);
    }
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getAttachmentsFolder_(customFolderId) {
  const targetId = customFolderId || GDRIVE_FOLDER_ID;
  if (targetId) {
    try {
      return DriveApp.getFolderById(targetId);
    } catch (e) {
      // Fallback to named folder
    }
  }
  const folders = DriveApp.getFoldersByName('LRMS_Live_Attachments');
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder('LRMS_Live_Attachments');
}

function serializeRecordForCell_(record, storeName) {
  const jsonStr = JSON.stringify(record);
  if (jsonStr.length <= MAX_CELL_CHARS) {
    return jsonStr;
  }
  // Offload large payload (e.g., base64 PDF/image in documents) to Google Drive
  const folder = getAttachmentsFolder_();
  const fileName = `lrms_${storeName}_${record.id}.json`;
  const existing = folder.getFilesByName(fileName);
  let file;
  if (existing.hasNext()) {
    file = existing.next();
    file.setContent(jsonStr);
  } else {
    file = folder.createFile(fileName, jsonStr, MimeType.PLAIN_TEXT);
  }
  return JSON.stringify({ __driveFileId: file.getId(), id: record.id });
}

function deserializeRecordFromCell_(cellValue) {
  if (!cellValue) return null;
  const parsed = JSON.parse(cellValue);
  if (parsed && parsed.__driveFileId) {
    try {
      const file = DriveApp.getFileById(parsed.__driveFileId);
      return JSON.parse(file.getBlob().getDataAsString());
    } catch (e) {
      return parsed;
    }
  }
  return parsed;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// =====================================================
//  HTTP GET HANDLER
// =====================================================
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const action = params.action || 'ping';

  try {
    if (action === 'ping') {
      return jsonResponse_({ success: true, status: 'pong', serverTime: Date.now() });
    }

    if (action === 'pull') {
      const since = Number(params.since || 0);
      const storesParam = params.stores ? params.stores.split(',') : VALID_STORES;
      const ss = getSpreadsheet_();
      const serverTime = Date.now();
      const data = {};

      storesParam.forEach(function (store) {
        if (VALID_STORES.indexOf(store) === -1) return;
        const sheet = getOrCreateSheet_(ss, store);
        const lastRow = sheet.getLastRow();
        const records = [];
        if (lastRow > 1) {
          const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
          for (let i = 0; i < values.length; i++) {
            const rowId = String(values[i][0] || '').trim();
            const updatedAt = Number(values[i][1] || 0);
            const rawJson = values[i][2];
            if (!rowId || !rawJson) continue;
            if (since === 0 || updatedAt > since) {
              try {
                const rec = deserializeRecordFromCell_(rawJson);
                if (rec) records.push(rec);
              } catch (err) {
                // Skip malformed row
              }
            }
          }
        }
        data[store] = records;
      });

      // Pull hard-deletes since `since`
      const deletes = [];
      if (since > 0) {
        const delSheet = getOrCreateSheet_(ss, DELETES_SHEET);
        const delLastRow = delSheet.getLastRow();
        if (delLastRow > 1) {
          const delValues = delSheet.getRange(2, 1, delLastRow - 1, 3).getValues();
          for (let i = 0; i < delValues.length; i++) {
            const dStore = String(delValues[i][0] || '');
            const dId = String(delValues[i][1] || '');
            const dAt = Number(delValues[i][2] || 0);
            if (dStore && dId && dAt > since) {
              deletes.push({ store: dStore, id: dId, deletedAt: dAt });
            }
          }
        }
      }

      return jsonResponse_({
        success: true,
        serverTime: serverTime,
        since: since,
        data: data,
        deletes: deletes
      });
    }

    // ---- Backward-compatible Google Drive Backup Actions ----
    if (action === 'list') {
      const folder = getAttachmentsFolder_(params.folderId);
      const files = folder.getFiles();
      const list = [];
      while (files.hasNext()) {
        const f = files.next();
        if (f.getName().endsWith('.json') && !f.getName().startsWith('lrms_')) {
          list.push({
            id: f.getId(),
            name: f.getName(),
            size: f.getSize(),
            modified: f.getLastUpdated().toISOString()
          });
        }
      }
      list.sort((a, b) => new Date(b.modified) - new Date(a.modified));
      return jsonResponse_({ success: true, files: list });
    }

    if (action === 'download' && params.fileId) {
      const file = DriveApp.getFileById(params.fileId);
      return jsonResponse_({ success: true, content: file.getBlob().getDataAsString() });
    }

    return jsonResponse_({ success: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  }
}

// =====================================================
//  HTTP POST HANDLER (Concurrency-safe with LockService)
// =====================================================
function doPost(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  let body = {};
  try {
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
  } catch (err) {
    return jsonResponse_({ success: false, error: 'Invalid JSON body' });
  }

  const action = body.action || params.action || '';

  // Handle Google Drive Backup actions (no sheet lock needed)
  if (action === 'upload') {
    try {
      const folder = getAttachmentsFolder_(body.folderId);
      const file = folder.createFile(body.fileName, body.content, MimeType.PLAIN_TEXT);
      return jsonResponse_({ success: true, fileId: file.getId(), fileName: file.getName() });
    } catch (err) {
      return jsonResponse_({ success: false, error: err.message });
    }
  }
  if (action === 'list') {
    return doGet({ parameter: { action: 'list', folderId: body.folderId || params.folderId } });
  }
  if (action === 'download') {
    return doGet({ parameter: { action: 'download', fileId: body.fileId || params.fileId } });
  }
  if (action === 'delete' && body.fileId && !body.store) {
    try {
      DriveApp.getFileById(body.fileId).setTrashed(true);
      return jsonResponse_({ success: true });
    } catch (err) {
      return jsonResponse_({ success: false, error: err.message });
    }
  }

  // Acquire ScriptLock so concurrent writes from multiple users never collide
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return jsonResponse_({ success: false, error: 'Server busy, please retry.' });
  }

  try {
    const ss = getSpreadsheet_();
    const now = Date.now();

    if (action === 'upsert') {
      const store = body.store;
      const record = body.record;
      if (VALID_STORES.indexOf(store) === -1 || !record || !record.id) {
        return jsonResponse_({ success: false, error: 'Invalid store or record.id' });
      }
      record._updatedAt = now;
      upsertRecord_(ss, store, record, now);
      return jsonResponse_({ success: true, id: record.id, serverTime: now });
    }

    if (action === 'batchUpsert') {
      const items = Array.isArray(body.items) ? body.items : [];
      const grouped = {};
      items.forEach(function (item) {
        if (!item || VALID_STORES.indexOf(item.store) === -1 || !item.record || !item.record.id) return;
        item.record._updatedAt = now;
        if (!grouped[item.store]) grouped[item.store] = [];
        grouped[item.store].push(item.record);
      });

      Object.keys(grouped).forEach(function (store) {
        batchUpsertRecords_(ss, store, grouped[store], now);
      });
      return jsonResponse_({ success: true, count: items.length, serverTime: now });
    }

    if (action === 'delete' && body.store && body.id) {
      const store = body.store;
      const id = String(body.id);
      if (VALID_STORES.indexOf(store) === -1) {
        return jsonResponse_({ success: false, error: 'Invalid store' });
      }
      deleteRecord_(ss, store, id, now);
      return jsonResponse_({ success: true, id: id, serverTime: now });
    }

    if (action === 'clear' && body.store) {
      const store = body.store;
      if (VALID_STORES.indexOf(store) === -1) {
        return jsonResponse_({ success: false, error: 'Invalid store' });
      }
      const sheet = getOrCreateSheet_(ss, store);
      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        sheet.deleteRows(2, lastRow - 1);
      }
      return jsonResponse_({ success: true, store: store, serverTime: now });
    }

    return jsonResponse_({ success: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function upsertRecord_(ss, store, record, now) {
  const sheet = getOrCreateSheet_(ss, store);
  const id = String(record.id);
  const serialized = serializeRecordForCell_(record, store);
  const lastRow = sheet.getLastRow();

  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        sheet.getRange(i + 2, 2, 1, 2).setValues([[now, serialized]]);
        return;
      }
    }
  }
  sheet.appendRow([id, now, serialized]);
}

function batchUpsertRecords_(ss, store, records, now) {
  const sheet = getOrCreateSheet_(ss, store);
  const lastRow = sheet.getLastRow();
  const idToRow = {};

  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      idToRow[String(ids[i][0])] = i + 2;
    }
  }

  const toAppend = [];
  records.forEach(function (record) {
    const id = String(record.id);
    const serialized = serializeRecordForCell_(record, store);
    if (idToRow[id]) {
      sheet.getRange(idToRow[id], 2, 1, 2).setValues([[now, serialized]]);
    } else {
      toAppend.push([id, now, serialized]);
    }
  });

  if (toAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, 3).setValues(toAppend);
  }
}

function deleteRecord_(ss, store, id, now) {
  const sheet = getOrCreateSheet_(ss, store);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) === id) {
        sheet.deleteRow(i + 2);
      }
    }
  }
  const delSheet = getOrCreateSheet_(ss, DELETES_SHEET);
  delSheet.appendRow([store, id, now]);
}
