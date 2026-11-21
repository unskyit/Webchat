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
