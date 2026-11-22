// storage.js - Local IndexedDB History, Contacts, Thumbnails & Share Target Inbox

const LocalStore = {
  DB_NAME: 'WebchatHistoryDB',
  DB_VERSION: 1,
  SHARE_DB_NAME: 'WebchatShareInboxDB',
  _db: null,

  getDeviceIdentity() {
    let deviceId = '';
    let deviceName = '';
    try {
      deviceId = localStorage.getItem('wchat_device_id') || '';
      if (!deviceId) {
        deviceId = Utils.generateId().slice(0, 16);
        localStorage.setItem('wchat_device_id', deviceId);
      }
      deviceName = localStorage.getItem('wchat_device_name') || '';
      if (!deviceName) {
        deviceName = Utils.detectDeviceName();
        localStorage.setItem('wchat_device_name', deviceName);
      }
    } catch (e) {
      deviceId = deviceId || Utils.generateId().slice(0, 16);
      deviceName = deviceName || Utils.detectDeviceName();
    }
    return { deviceId, deviceName };
  },

  setDeviceName(name) {
    const clean = String(name || '').trim().slice(0, 40) || Utils.detectDeviceName();
    try {
      localStorage.setItem('wchat_device_name', clean);
    } catch (e) {}
    return clean;
  },

  async deriveQuickRoomId(pairKey) {
    if (!pairKey) return null;
    const digest = await Utils.sha256Hex(`webchat-qc-v1:${pairKey}`);
    return `qc-${digest.slice(0, 16)}`;
  },

  async _open() {
    if (this._db) return this._db;
    if (!('indexedDB' in window)) return null;
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.DB_NAME, this.DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains('contacts')) {
            const cStore = db.createObjectStore('contacts', { keyPath: 'id' });
            cStore.createIndex('lastActivity', 'lastActivity', { unique: false });
          }
          if (!db.objectStoreNames.contains('messages')) {
            const mStore = db.createObjectStore('messages', { keyPath: 'id' });
            mStore.createIndex('threadId', 'threadId', { unique: false });
            mStore.createIndex('ts', 'ts', { unique: false });
          }
        };
        req.onsuccess = () => {
          this._db = req.result;
          resolve(this._db);
        };
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  },

  async getContacts() {
    const db = await this._open();
    if (!db) return [];
    return new Promise((resolve) => {
      const tx = db.transaction('contacts', 'readonly');
      const req = tx.objectStore('contacts').getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  },

  async getContact(id) {
    if (!id) return null;
    const db = await this._open();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction('contacts', 'readonly');
      const req = tx.objectStore('contacts').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  },

  async upsertContact(data) {
    if (!data || !data.id) return null;
    const db = await this._open();
    if (!db) return data;
    const existing = await this.getContact(data.id);
    const now = Date.now();
    const merged = {
      id: data.id,
      peerName: data.peerName || (existing && existing.peerName) || 'Peer Device',
      customName: data.customName !== undefined ? data.customName : existing ? existing.customName : '',
      avatarColor: (existing && existing.avatarColor) || Utils.getAvatarColor(data.id),
      pairKey: data.pairKey || (existing && existing.pairKey) || null,
      lastPin: data.lastPin || (existing && existing.lastPin) || null,
      lastConnectedAt: data.lastConnectedAt || (existing && existing.lastConnectedAt) || now,
      lastActivity: data.lastActivity || now,
      lastMessagePreview:
        data.lastMessagePreview !== undefined
          ? data.lastMessagePreview
          : existing
            ? existing.lastMessagePreview
            : 'Connected via P2P',
      messageCount:
        data.messageCount !== undefined ? data.messageCount : existing ? existing.messageCount || 0 : 0
    };
    return new Promise((resolve) => {
      const tx = db.transaction('contacts', 'readwrite');
      tx.objectStore('contacts').put(merged);
      tx.oncomplete = () => resolve(merged);
      tx.onerror = () => resolve(merged);
    });
  },

  async renameContact(id, newName) {
    const existing = await this.getContact(id);
    if (!existing) return null;
    const trimmed = String(newName || '').trim().slice(0, 48);
    return this.upsertContact({
      ...existing,
      customName: trimmed,
      lastActivity: existing.lastActivity
    });
  },

  getDisplayName(contact) {
    if (!contact) return 'Peer';
    return (contact.customName && contact.customName.trim()) || contact.peerName || 'Peer';
  },

  async addMessage(threadId, msg) {
    if (!threadId || !msg) return;
    const db = await this._open();
    if (!db) return;

    const record = {
      id: msg.id || `m-${Utils.generateId()}`,
      threadId,
      sender: msg.sender === 'self' ? 'self' : 'peer',
      kind: msg.kind || 'text',
      text: msg.text || '',
      reply: msg.reply || null,
      fileName: msg.fileName || '',
      fileSize: msg.fileSize || 0,
      fileMime: msg.fileMime || '',
      thumbDataUrl: msg.thumbDataUrl || null,
      ts: msg.ts || Date.now()
    };

    const preview =
      record.kind === 'file'
        ? `📎 ${record.fileName || 'File'}`
        : record.kind === 'drawing'
          ? '🎨 Drawing'
          : record.text.slice(0, 90);

    const existing = await this.getContact(threadId);
    const nextCount = (existing ? existing.messageCount || 0 : 0) + 1;

    await new Promise((resolve) => {
      const tx = db.transaction(['messages', 'contacts'], 'readwrite');
      tx.objectStore('messages').put(record);
      if (existing) {
        existing.lastMessagePreview = preview;
        existing.lastActivity = record.ts;
        existing.messageCount = nextCount;
        tx.objectStore('contacts').put(existing);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async getMessages(threadId) {
    if (!threadId) return [];
    const db = await this._open();
    if (!db) return [];
    return new Promise((resolve) => {
      const tx = db.transaction('messages', 'readonly');
      const idx = tx.objectStore('messages').index('threadId');
      const req = idx.getAll(IDBKeyRange.only(threadId));
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => (a.ts || 0) - (b.ts || 0));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  },

  async clearMessagesForThread(threadId) {
    if (!threadId) return;
    const db = await this._open();
    if (!db) return;
    const existing = await this.getContact(threadId);
    await new Promise((resolve) => {
      const tx = db.transaction(['messages', 'contacts'], 'readwrite');
      const mStore = tx.objectStore('messages');
      const idx = mStore.index('threadId');
      const req = idx.openKeyCursor(IDBKeyRange.only(threadId));
      req.onsuccess = (ev) => {
        const cursor = ev.target.result;
        if (cursor) {
          mStore.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      if (existing) {
        existing.messageCount = 0;
        existing.lastMessagePreview = 'History cleared';
        tx.objectStore('contacts').put(existing);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async deleteThreads(threadIds) {
    if (!Array.isArray(threadIds) || !threadIds.length) return;
    const db = await this._open();
    if (!db) return;
    for (const threadId of threadIds) {
      await new Promise((resolve) => {
        const tx = db.transaction(['messages', 'contacts'], 'readwrite');
        const mStore = tx.objectStore('messages');
        const idx = mStore.index('threadId');
        const req = idx.openKeyCursor(IDBKeyRange.only(threadId));
        req.onsuccess = (ev) => {
          const cursor = ev.target.result;
          if (cursor) {
            mStore.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
        tx.objectStore('contacts').delete(threadId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  },

  async clearAllHistory() {
    const db = await this._open();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(['messages', 'contacts'], 'readwrite');
      tx.objectStore('messages').clear();
      tx.objectStore('contacts').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  // Create a lightweight <= 260px JPEG thumbnail for local chat history previews
  createThumbnail(sourceUrl, maxDim = 260) {
    return new Promise((resolve) => {
      if (!sourceUrl) return resolve(null);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/jpeg', 0.72));
        } catch (e) {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = sourceUrl;
    });
  },

  // Pop Android Share Target payload stored by sw.js
  async popShareInbox() {
    if (!('indexedDB' in window)) return null;
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.SHARE_DB_NAME, 1);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains('inbox')) {
            db.createObjectStore('inbox', { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('inbox', 'readwrite');
          const store = tx.objectStore('inbox');
          const getReq = store.get('latest');
          getReq.onsuccess = () => {
            const payload = getReq.result || null;
            if (payload) store.delete('latest');
            tx.oncomplete = () => {
              db.close();
              resolve(payload);
            };
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        };
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }
};
