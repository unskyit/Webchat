// filesystem.js - Direct-to-Disk Streaming & Auto-Save Directory

const FileSystem = {
  directoryHandle: null,
  sessionFolder: null,
  folderName: null,

  // Explicitly disable on Mobile: Android Scoped Storage / iOS sandboxing traps API-saved files.
  // Mobile browsers route files cleanly to the native Downloads folder.
  isSupported:
    'showDirectoryPicker' in window &&
    !/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent),

  async requestDirectory() {
    if (!this.isSupported) {
      if (window.App && App.showAlert) {
        App.showAlert(
          'Direct folder selection is restricted on mobile devices. Files will save through your device Downloads folder.',
          'Mobile Storage'
        );
      }
      return false;
    }
    try {
      this.directoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      this.folderName = `Webchat-Session-${dateStr}`;
      this.sessionFolder = await this.directoryHandle.getDirectoryHandle(this.folderName, { create: true });
      return true;
    } catch (e) {
      if (e && e.name !== 'AbortError') {
        console.warn('Directory selection failed:', e);
      }
      return false;
    }
  },

  async createWritable(filename) {
    if (!this.sessionFolder) return null;
    try {
      const safeName = Utils.sanitizeFilename(filename);
      const fileHandle = await this.sessionFolder.getFileHandle(safeName, { create: true });
      const stream = await fileHandle.createWritable();
      return { stream, fileHandle };
    } catch (e) {
      console.error('Failed to create writable stream:', e);
      return null;
    }
  }
};
