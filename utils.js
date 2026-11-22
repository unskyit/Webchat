// utils.js - Cryptography, encoding, formatting, and safe DOM helpers

const Utils = {
  // Cryptographically strong random ID
  generateId: () => {
    const array = new Uint8Array(16);
    window.crypto.getRandomValues(array);
    return Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
  },

  // Generate a friendly 6-character alphanumeric room PIN
  generatePin: () => {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    let pin = '';
    for (let i = 0; i < bytes.length; i++) {
      pin += chars[bytes[i] % chars.length];
    }
    return pin;
  },

  // SHA-256 hex digest (with lightweight deterministic fallback if subtle crypto is unavailable)
  sha256Hex: async (input) => {
    const str = String(input || '');
    if (window.crypto && window.crypto.subtle) {
      try {
        const data = new TextEncoder().encode(str);
        const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      } catch (e) {}
    }
    // Fallback FNV-1a 64-bit-ish hex
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    return (
      (h1 >>> 0).toString(16).padStart(8, '0') +
      (h2 >>> 0).toString(16).padStart(8, '0')
    );
  },

  // Base64URL Encoding (Safe for URLs, handles UTF-8 & large payloads without stack overflow)
  encodeBase64Url: (str) => {
    const utf8Bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < utf8Bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, utf8Bytes.subarray(i, i + chunk));
    }
    const base64 = btoa(binary);
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },

  // Base64URL Decoding
  decodeBase64Url: (base64Url) => {
    try {
      if (!base64Url || typeof base64Url !== 'string') return null;
      let base64 = base64Url.trim().replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4) base64 += '=';
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    } catch (e) {
      return null;
    }
  },

  // Escape HTML special characters to prevent XSS
  escapeHtml: (str) => {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // Safely escape text and convert http(s) URLs to clickable links
  linkifySafe: (str) => {
    const escaped = Utils.escapeHtml(str);
    return escaped.replace(
      /(https?:\/\/[^\s<>"']+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer" class="msg-link">$1</a>'
    );
  },

  // Human-readable byte size formatting
  formatBytes: (bytes, decimals = 2) => {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
    const val = bytes / Math.pow(k, i);
    return `${val.toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
  },

  // Human-readable transfer speed formatting
  formatSpeed: (bytesPerSec) => {
    if (!bytesPerSec || bytesPerSec <= 0) return '0 KB/s';
    if (bytesPerSec >= 1024 * 1024) {
      return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
    }
    return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  },

  // Human-readable ETA formatting
  formatEta: (seconds) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    if (seconds < 60) return `${Math.ceil(seconds)}s left`;
    const mins = Math.floor(seconds / 60);
    const secs = Math.ceil(seconds % 60);
    return `${mins}m ${secs}s left`;
  },

  // Date & time formatting helpers for chat history
  formatTime: (ts) => {
    try {
      return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  },

  formatDateDivider: (ts) => {
    const d = new Date(ts || Date.now());
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msgDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - msgDayStart) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  },

  formatListTime: (ts) => {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msgDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - msgDayStart) / 86400000);
    if (diffDays === 0) return Utils.formatTime(ts);
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  },

  getInitials: (name) => {
    const clean = String(name || 'P').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  },

  getAvatarColor: (seed) => {
    const palette = ['#2563eb', '#4f46e5', '#0d9488', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777'];
    const str = String(seed || 'x');
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) | 0;
    return palette[Math.abs(hash) % palette.length];
  },

  detectDeviceName: () => {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android Phone';
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Windows/i.test(ua)) return 'Windows PC';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
    if (/Linux/i.test(ua)) return 'Linux PC';
    return 'Webchat Device';
  },

  // Sanitize filenames for File System Access API
  sanitizeFilename: (name) => {
    const fallback = `file-${Date.now()}`;
    if (!name || typeof name !== 'string') return fallback;
    const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
    return cleaned || fallback;
  },

  // DOM creation helper to prevent XSS
  createElement: (tag, textContent = '', className = '') => {
    const el = document.createElement(tag);
    if (textContent) el.textContent = textContent;
    if (className) el.className = className;
    return el;
  }
};
