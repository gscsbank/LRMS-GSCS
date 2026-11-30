// js/db.js
// Offline IndexedDB Wrapper + Google Apps Script Live Sync for LRMS

const DB_NAME = 'lrms_offline_db';
const DB_VERSION = 5;

const DEFAULT_LIVE_SYNC_URL = 'https://script.google.com/macros/s/AKfycbzSPmNyd8TGX99J1HEj0U1yD6Xo5elyRwD9rhufjgcMAm3S92ME5vMOAbhhsLJgDcs/exec';
const SYNC_URL_KEY = 'lrms_live_sync_url';
const SYNC_FALLBACK_URL_KEY = 'lrms_gdrive_webapp_url';
const SYNC_LAST_TS_KEY = 'lrms_live_last_sync_ts';
const SYNC_QUEUE_KEY = 'lrms_live_sync_queue';
const SYNC_POLL_MS = 8000;

window.db = {
    _db: null,

    init: function () {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onupgradeneeded = (e) => {
                const db = e.target.result;

                if (!db.objectStoreNames.contains('customers')) {
                    db.createObjectStore('customers', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('actions')) {
                    const actionStore = db.createObjectStore('actions', { keyPath: 'id' });
                    actionStore.createIndex('customerAccountNo', 'customerAccountNo', { unique: false });
                    actionStore.createIndex('followUpDate', 'followUpDate', { unique: false });
                }
                if (!db.objectStoreNames.contains('documents')) {
                    const docStore = db.createObjectStore('documents', { keyPath: 'id' });
                    docStore.createIndex('customerAccountNo', 'customerAccountNo', { unique: false });
                }
                if (!db.objectStoreNames.contains('users')) {
                    const userStore = db.createObjectStore('users', { keyPath: 'id' });
                    userStore.createIndex('username', 'username', { unique: true });
                }
                if (!db.objectStoreNames.contains('activity_logs')) {
                    const logStore = db.createObjectStore('activity_logs', { keyPath: 'id' });
                    logStore.createIndex('timestamp', 'timestamp', { unique: false });
                }
                if (!db.objectStoreNames.contains('restructures')) {
                    const resStore = db.createObjectStore('restructures', { keyPath: 'id' });
                    resStore.createIndex('customerAccountNo', 'customerAccountNo', { unique: false });
                    resStore.createIndex('status', 'status', { unique: false });
                }
                if (!db.objectStoreNames.contains('message_queue')) {
                    const msgStore = db.createObjectStore('message_queue', { keyPath: 'id' });
                    msgStore.createIndex('scheduledDate', 'scheduledDate', { unique: false });
                    msgStore.createIndex('status', 'status', { unique: false });
                }
                if (!db.objectStoreNames.contains('npl_statements')) {
                    const nplStore = db.createObjectStore('npl_statements', { keyPath: 'id' });
                    nplStore.createIndex('month', 'month', { unique: true });
                }
            };

            request.onsuccess = (e) => {
                this._db = e.target.result;
                resolve(this._db);
            };

            request.onerror = (e) => {
                console.error("IndexedDB error:", e.target.error);
                reject(e.target.error);
            };
        });
    },

    getDB: async function () {
        if (!this._db) {
            await this.init();
        }
        return this._db;
    },

    uuidv4: function () {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    },

    // Internal local-only write helpers (used by sync pull so we don't re-enqueue pulled data)
    _localPut: async function (storeName, data) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.put(data);
            request.onsuccess = () => resolve(data.id);
            request.onerror = () => reject(request.error);
        });
    },

    _localDelete: async function (storeName, id) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.delete(id);
            request.onsuccess = () => resolve(true);
            request.onerror = () => reject(request.error);
        });
    },

    add: async function (storeName, data) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            data.id = data.id || this.uuidv4();
            data._updatedAt = Date.now();
            const request = store.add(data);
            request.onsuccess = () => {
                window.lrmsLiveSync?.enqueue({ op: 'upsert', store: storeName, record: data });
                resolve(data.id);
            };
            request.onerror = () => reject(request.error);
        });
    },

    set: async function (storeName, data) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            if (!data.id) data.id = this.uuidv4();
            data._updatedAt = Date.now();
            const request = store.put(data);
            request.onsuccess = () => {
                window.lrmsLiveSync?.enqueue({ op: 'upsert', store: storeName, record: data });
                resolve(data.id);
            };
            request.onerror = () => reject(request.error);
        });
    },

    get: async function (storeName, id) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.get(id);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    getAll: async function (storeName) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => reject(request.error);
        });
    },

    getByIndex: async function (storeName, indexName, value) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const index = store.index(indexName);
            const request = index.getAll(value);
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => reject(request.error);
        });
    },

    update: async function (storeName, id, updates) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const getRequest = store.get(id);
            getRequest.onsuccess = () => {
                const data = getRequest.result;
                if (!data) return reject(new Error('Document not found'));
                const updatedData = { ...data, ...updates, _updatedAt: Date.now() };
                const putRequest = store.put(updatedData);
                putRequest.onsuccess = () => {
                    window.lrmsLiveSync?.enqueue({ op: 'upsert', store: storeName, record: updatedData });
                    resolve(true);
                };
                putRequest.onerror = () => reject(putRequest.error);
            };
            getRequest.onerror = () => reject(getRequest.error);
        });
    },

    delete: async function (storeName, id) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.delete(id);
            request.onsuccess = () => {
                window.lrmsLiveSync?.enqueue({ op: 'delete', store: storeName, id: id });
                resolve(true);
            };
            request.onerror = () => reject(request.error);
        });
    },

    clear: async function (storeName) {
        const db = await this.getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const request = store.clear();
            request.onsuccess = () => {
                window.lrmsLiveSync?.enqueue({ op: 'clear', store: storeName });
                resolve(true);
            };
            request.onerror = () => reject(request.error);
        });
    }
};

// =====================================================
//  GOOGLE APPS SCRIPT LIVE SYNC ENGINE
// =====================================================
window.lrmsLiveSync = {
    _pollTimer: null,
    _flushTimer: null,
    _isSyncing: false,
    _status: 'idle', // 'idle' | 'syncing' | 'synced' | 'offline' | 'unconfigured' | 'error'
    _lastError: null,

    getUrl: function () {
        const OLD_LEGACY_URL = 'https://script.google.com/macros/s/AKfycbztSwwGSQkUPZz78OMfICplOlPJD8QEjJnuddrwJg_Wnv-meDKpWbvbcLhE1gbyBI0S/exec';
        const liveUrl = (localStorage.getItem(SYNC_URL_KEY) || '').trim();
        if (liveUrl && liveUrl !== OLD_LEGACY_URL) return liveUrl;
        const fallbackUrl = (localStorage.getItem(SYNC_FALLBACK_URL_KEY) || '').trim();
        if (fallbackUrl && fallbackUrl !== OLD_LEGACY_URL) return fallbackUrl;
        return DEFAULT_LIVE_SYNC_URL;
    },

    setUrl: function (url) {
        const clean = (url || '').trim();
        localStorage.setItem(SYNC_URL_KEY, clean);
        localStorage.setItem(SYNC_LAST_TS_KEY, '0');
        if (clean) {
            this.startPolling();
            this.syncNow(true);
        } else {
            this.stopPolling();
            this._setStatus('unconfigured');
        }
    },

    isEnabled: function () {
        return Boolean(this.getUrl());
    },

    _setStatus: function (status, detail = null) {
        this._status = status;
        this._lastError = detail;
        window.dispatchEvent(new CustomEvent('lrms:syncstatus', {
            detail: { status, detail, pending: this._loadQueue().length }
        }));
    },

    _loadQueue: function () {
        try {
            return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
        } catch (e) {
            return [];
        }
    },

    _saveQueue: function (q) {
        try {
            localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(q));
        } catch (e) {
            console.warn('Sync queue storage full:', e);
        }
    },

    enqueue: function (item) {
        if (!this.isEnabled()) return;
        const queue = this._loadQueue();

        // Coalesce duplicate upserts/deletes for the same store+id
        const itemId = item.record ? item.record.id : item.id;
        const filtered = queue.filter(q => {
            if (item.op === 'clear') return q.store !== item.store;
            const qId = q.record ? q.record.id : q.id;
            return !(q.store === item.store && qId === itemId);
        });
        filtered.push({ ...item, ts: Date.now() });
        this._saveQueue(filtered);

        clearTimeout(this._flushTimer);
        this._flushTimer = setTimeout(() => {
            this.flushQueue().catch(() => {});
        }, 180);
    },

    flushQueue: async function () {
        const url = this.getUrl();
        if (!url) return false;
        if (!navigator.onLine) {
            this._setStatus('offline');
            return false;
        }

        const queue = this._loadQueue();
        if (queue.length === 0) return true;

        this._setStatus('syncing');
        try {
            // Send clears and deletes sequentially, batch all upserts together
            const clearsAndDeletes = queue.filter(q => q.op === 'clear' || q.op === 'delete');
            const upserts = queue.filter(q => q.op === 'upsert');

            for (const item of clearsAndDeletes) {
                const payload = item.op === 'clear'
                    ? { action: 'clear', store: item.store }
                    : { action: 'delete', store: item.store, id: item.id };
                const resp = await fetch(url, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    headers: { 'Content-Type': 'text/plain' },
                    keepalive: true
                });
                const res = await resp.json().catch(() => ({ success: false }));
                if (!res.success) throw new Error(res.error || 'Sync write failed');
            }

            // Batch upserts in chunks of 50 to stay well under Apps Script payload limits
            for (let i = 0; i < upserts.length; i += 50) {
                const chunk = upserts.slice(i, i + 50).map(u => ({ store: u.store, record: u.record }));
                const resp = await fetch(url, {
                    method: 'POST',
                    body: JSON.stringify({ action: 'batchUpsert', items: chunk }),
                    headers: { 'Content-Type': 'text/plain' },
                    keepalive: true
                });
                const res = await resp.json().catch(() => ({ success: false }));
                if (!res.success) throw new Error(res.error || 'Batch upsert failed');
            }

            // Clear only the items we just flushed (preserve any new items added mid-flight)
            const currentQueue = this._loadQueue();
            const flushedTimestamps = new Set(queue.map(q => q.ts));
            const remaining = currentQueue.filter(q => !flushedTimestamps.has(q.ts));
            this._saveQueue(remaining);

            this._setStatus('synced');
            return true;
        } catch (err) {
            console.warn('Live Sync push failed (will retry):', err.message);
            this._setStatus(navigator.onLine ? 'error' : 'offline', err.message);
            return false;
        }
    },

    pullChanges: async function (fullReset = false) {
        const url = this.getUrl();
        if (!url) {
            this._setStatus('unconfigured');
            return { changed: false };
        }
        if (!navigator.onLine) {
            this._setStatus('offline');
            return { changed: false };
        }

        const since = fullReset ? 0 : Number(localStorage.getItem(SYNC_LAST_TS_KEY) || 0);
        const sep = url.includes('?') ? '&' : '?';
        const pullUrl = `${url}${sep}action=pull&since=${since}`;

        const resp = await fetch(pullUrl, { method: 'GET' });
        const result = await resp.json().catch(() => null);
        if (!result || !result.success) {
            throw new Error((result && result.error) || 'Invalid sync response');
        }

        const pendingIds = new Set(
            this._loadQueue().map(q => `${q.store}:${q.record ? q.record.id : q.id}`)
        );

        let changeCount = 0;
        const storesChanged = new Set();
        const data = result.data || {};

        for (const storeName of Object.keys(data)) {
            const records = data[storeName] || [];
            for (const rec of records) {
                if (!rec || !rec.id) continue;
                if (pendingIds.has(`${storeName}:${rec.id}`)) continue;
                await window.db._localPut(storeName, rec);
                changeCount++;
                storesChanged.add(storeName);
            }
        }

        const deletes = result.deletes || [];
        for (const del of deletes) {
            if (!del || !del.store || !del.id) continue;
            if (pendingIds.has(`${del.store}:${del.id}`)) continue;
            await window.db._localDelete(del.store, del.id);
            changeCount++;
            storesChanged.add(del.store);
        }

        if (result.serverTime) {
            localStorage.setItem(SYNC_LAST_TS_KEY, String(result.serverTime));
        }

        if (changeCount > 0) {
            if (typeof window.invalidateCache === 'function') {
                window.invalidateCache('all');
            }
            window.dispatchEvent(new CustomEvent('lrms:datasync', {
                detail: { count: changeCount, stores: Array.from(storesChanged) }
            }));
        }

        this._setStatus('synced');
        return { changed: changeCount > 0, count: changeCount, stores: Array.from(storesChanged) };
    },

    // Push all existing local IndexedDB records to Google Sheets (useful for first-time migration)
    pushAllLocalData: async function () {
        const url = this.getUrl();
        if (!url) throw new Error('Live Sync URL is not configured.');
        const stores = ['customers', 'actions', 'users', 'restructures', 'message_queue', 'npl_statements', 'activity_logs', 'documents'];
        const allItems = [];
        for (const store of stores) {
            const rows = await window.db.getAll(store);
            rows.forEach(r => {
                if (r && r.id) allItems.push({ store, record: r });
            });
        }
        if (allItems.length === 0) return 0;

        this._setStatus('syncing');

        // Build size-aware batches (keep each POST under ~400KB and max 25 items)
        const batches = [];
        let currentBatch = [];
        let currentBytes = 0;

        for (const item of allItems) {
            const itemSize = JSON.stringify(item).length;
            if (currentBatch.length >= 25 || (currentBatch.length > 0 && currentBytes + itemSize > 400000)) {
                batches.push(currentBatch);
                currentBatch = [];
                currentBytes = 0;
            }
            currentBatch.push(item);
            currentBytes += itemSize;
        }
        if (currentBatch.length > 0) batches.push(currentBatch);

        for (let b = 0; b < batches.length; b++) {
            const chunk = batches[b];
            const resp = await fetch(url, {
                method: 'POST',
                body: JSON.stringify({ action: 'batchUpsert', items: chunk }),
                headers: { 'Content-Type': 'text/plain' }
            });
            const rawText = await resp.text();
            let res;
            try {
                res = JSON.parse(rawText);
            } catch (e) {
                throw new Error(`Server returned non-JSON (batch ${b + 1}/${batches.length}): ` + rawText.substring(0, 150));
            }
            if (!res.success) throw new Error(res.error || `Upload failed on batch ${b + 1}/${batches.length}`);
        }

        this._setStatus('synced');
        return allItems.length;
    },

    syncNow: async function (fullReset = false) {
        if (this._isSyncing) return;
        if (!this.isEnabled()) {
            this._setStatus('unconfigured');
            return;
        }
        this._isSyncing = true;
        this._setStatus('syncing');
        try {
            await this.flushQueue();
            await this.pullChanges(fullReset);
        } catch (err) {
            console.warn('Live Sync error:', err.message);
            this._setStatus(navigator.onLine ? 'error' : 'offline', err.message);
        } finally {
            this._isSyncing = false;
        }
    },

    startPolling: function (intervalMs = SYNC_POLL_MS) {
        this.stopPolling();
        if (!this.isEnabled()) {
            this._setStatus('unconfigured');
            return;
        }
        this._pollTimer = setInterval(() => {
            if (document.visibilityState === 'visible') {
                this.syncNow(false);
            }
        }, intervalMs);
    },

    stopPolling: function () {
        if (this._pollTimer) {
            clearInterval(this._pollTimer);
            this._pollTimer = null;
        }
    }
};

// Initialize DB on load and start Live Sync
window.db.init()
    .then(() => {
        if (window.lrmsLiveSync.isEnabled()) {
            window.lrmsLiveSync.syncNow(false);
            window.lrmsLiveSync.startPolling();
        } else {
            window.lrmsLiveSync._setStatus('unconfigured');
        }
    })
    .catch(err => console.error("Failed to initialize offline DB", err));

window.addEventListener('online', () => {
    window.lrmsLiveSync.syncNow(false);
});
