// webrtc.js - High-Speed Dual-Channel WebRTC P2P Engine

class P2PConnection {
  constructor(appController) {
    this.pc = null;
    this.dc = null;       // Main control / chat / draw channel
    this.fileDc = null;   // Dedicated high-throughput ordered file channel
    this.app = appController;
    this.sessionId = Utils.generateId();
    this.config = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
      ],
      iceCandidatePoolSize: 4
    };
    this.fileQueue = [];
    this.isTransferring = false;
    this.activeTransfer = null;
    this.metrics = { txBytes: 0, rxBytes: 0 };

    this.screenStream = null;
    this.screenSender = null;
    this._disconnectTimer = null;
    this._ackTimer = null;
    this._destroyed = false;
    this._connectedNotified = false;
  }

  _initPC() {
    this.pc = new RTCPeerConnection(this.config);

    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc || this._destroyed) return;
      const state = this.pc.iceConnectionState;

      if (state === 'checking') {
        this.app.updateStatusText('Almost there...');
      } else if (state === 'connected' || state === 'completed') {
        if (this._disconnectTimer) {
          clearTimeout(this._disconnectTimer);
          this._disconnectTimer = null;
        }
        if (this.app.setReconnectingBanner) {
          this.app.setReconnectingBanner(false);
        }
      } else if (state === 'disconnected') {
        // Allow a 6-second grace period for transient mobile/Wi-Fi hiccups
        if (this.app.setReconnectingBanner) {
          this.app.setReconnectingBanner(true);
        }
        if (!this._disconnectTimer) {
          this._disconnectTimer = setTimeout(() => {
            if (
              this.pc &&
              !this._destroyed &&
              ['disconnected', 'failed', 'closed'].includes(this.pc.iceConnectionState)
            ) {
              this.app.onStateChange('ERR_PEER_DISCONNECTED', 'Session disconnected.');
              this.destroy();
            }
          }, 6000);
        }
      } else if (state === 'failed' || state === 'closed') {
        if (this._disconnectTimer) {
          clearTimeout(this._disconnectTimer);
          this._disconnectTimer = null;
        }
        this.app.onStateChange('ERR_PEER_DISCONNECTED', 'Session disconnected.');
        this.destroy();
      }
    };

    this.pc.ontrack = (event) => {
      if (event.streams && event.streams.length > 0) {
        this.app.onScreenCastReceived(event.streams[0]);
      }
    };
  }

  _setupDataChannel(channel) {
    const isFileChannel = channel.label === 'file';
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 1024 * 1024; // 1 MB low-water mark

    if (isFileChannel) {
      this.fileDc = channel;
    } else {
      this.dc = channel;
      channel.onopen = () => {
        if (!this._connectedNotified) {
          this._connectedNotified = true;
          this.app.onStateChange('CONNECTED');
        }
      };
      channel.onclose = () => {
        if (!this._destroyed) {
          this.app.onStateChange('CLOSED', 'Connection closed.');
          this.destroy();
        }
      };
    }

    channel.onerror = (err) => {
      console.warn(`DataChannel (${channel.label}) error:`, err);
    };

    channel.onmessage = (event) => {
      const len = event.data.byteLength !== undefined ? event.data.byteLength : event.data.length;
      this.metrics.rxBytes += len;
      if (typeof event.data === 'string') {
        const msg = Protocol.parsePayload(event.data);
        if (msg) this.app.onMessageRouter(msg);
      } else {
        this.app.onBinaryChunkReceived(event.data);
      }
    };
  }

  async _awaitIce() {
    return new Promise((resolve) => {
      if (!this.pc || this.pc.iceGatheringState === 'complete') return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (this.pc) this.pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => {
        if (!this.pc || this.pc.iceGatheringState === 'complete') finish();
      };
      this.pc.addEventListener('icegatheringstatechange', check);
      setTimeout(finish, 3500);
    });
  }

  async generateOffer() {
    this._initPC();
    const mainChannel = this.pc.createDataChannel('main', { ordered: true });
    this._setupDataChannel(mainChannel);
    const fileChannel = this.pc.createDataChannel('file', { ordered: true });
    this._setupDataChannel(fileChannel);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this._awaitIce();
    return Protocol.createSignal('offer', this.sessionId, this.pc.localDescription);
  }

  async acceptOfferAndGenerateAnswer(offerSignal) {
    this.sessionId = offerSignal.i;
    this._initPC();
    this.pc.ondatachannel = (e) => this._setupDataChannel(e.channel);
    await this.pc.setRemoteDescription(new RTCSessionDescription(offerSignal.s));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this._awaitIce();
    return Protocol.createSignal('answer', this.sessionId, this.pc.localDescription);
  }

  async acceptAnswer(answerSignal) {
    if (answerSignal.i !== this.sessionId) throw new Error('ERR_SESSION_MISMATCH');
    if (!this.pc || this.pc.signalingState !== 'have-local-offer') return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(answerSignal.s));
  }

  sendPayload(str) {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    try {
      this.dc.send(str);
      this.metrics.txBytes += str.length;
      return true;
    } catch (e) {
      console.warn('Failed to send payload:', e);
      return false;
    }
  }

  // Pick the dedicated file channel when open, falling back to main seamlessly
  _getFileChannel() {
    if (this.fileDc && this.fileDc.readyState === 'open') return this.fileDc;
    if (this.dc && this.dc.readyState === 'open') return this.dc;
    return null;
  }

  // Negotiate an optimal, browser-safe SCTP chunk size (64 KB to 128 KB)
  _getOptimalChunkSize() {
    const sctpMax = this.pc && this.pc.sctp && this.pc.sctp.maxMessageSize;
    if (sctpMax && Number.isFinite(sctpMax) && sctpMax >= 16384) {
      // Cap at 128 KB for maximum cross-browser throughput without Safari/Firefox SCTP stalls
      return Math.min(sctpMax, 131072);
    }
    return 65536; // 64 KB universally safe high-speed default
  }

  // Event-driven backpressure wait (zero busy-polling)
  _waitForBufferDrain(channel, lowWaterMark) {
    return new Promise((resolve) => {
      if (!channel || channel.readyState !== 'open' || channel.bufferedAmount <= lowWaterMark) {
        return resolve();
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        channel.removeEventListener('bufferedamountlow', onLow);
        channel.removeEventListener('close', done);
        clearTimeout(fallbackTimer);
        resolve();
      };
      const onLow = () => {
        if (channel.bufferedAmount <= lowWaterMark || channel.readyState !== 'open') done();
      };
      channel.addEventListener('bufferedamountlow', onLow);
      channel.addEventListener('close', done);
      // Safety fallback in case a browser misses the threshold event
      const fallbackTimer = setTimeout(() => {
        if (!settled) {
          if (channel.readyState !== 'open' || channel.bufferedAmount <= lowWaterMark) {
            done();
          } else {
            // Re-arm briefly
            const retry = setInterval(() => {
              if (settled || channel.readyState !== 'open' || channel.bufferedAmount <= lowWaterMark) {
                clearInterval(retry);
                done();
              }
            }, 25);
          }
        }
      }, 100);
    });
  }

  async toggleScreenCasting() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      this.app.showAlert('Screen sharing is not supported on this device or browser.', 'Unsupported');
      return;
    }

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
      if (this.screenSender && this.pc) {
        try {
          this.pc.removeTrack(this.screenSender);
        } catch (e) {}
        this.screenSender = null;
      }
      this.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.SCREEN_STOP }));
      if (this.app.setScreenCastButtonState) this.app.setScreenCastButtonState(false);
      return;
    }

    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = this.screenStream.getVideoTracks()[0];

      track.onended = () => {
        if (this.screenStream) this.toggleScreenCasting();
      };

      this.screenSender = this.pc.addTrack(track, this.screenStream);
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.sendPayload(
        JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.SCREEN_OFFER, sdp: this.pc.localDescription })
      );
      if (this.app.setScreenCastButtonState) this.app.setScreenCastButtonState(true);
    } catch (e) {
      console.warn('Screen casting failed or cancelled:', e);
    }
  }

  async handleScreenSignal(msg) {
    if (!this.pc) return;
    if (msg.type === Protocol.TYPES.SCREEN_OFFER) {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      this.sendPayload(
        JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.SCREEN_ANSWER, sdp: this.pc.localDescription })
      );
    } else if (msg.type === Protocol.TYPES.SCREEN_ANSWER) {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    } else if (msg.type === Protocol.TYPES.SCREEN_STOP) {
      const cont = document.getElementById('media-container');
      if (cont) cont.classList.add('hidden');
      const vid = document.getElementById('remote-screen');
      if (vid && vid.srcObject) vid.srcObject = null;
    }
  }

  enqueueFiles(files, batchId = null) {
    const fileArr = Array.from(files);
    const total = fileArr.length;
    for (let i = 0; i < total; i++) {
      this.fileQueue.push({ file: fileArr[i], bId: batchId, bTot: total });
    }
    if (!this.isTransferring) this.processFileQueue();
  }

  async processFileQueue() {
    if (this.fileQueue.length === 0 || this._destroyed) {
      this.isTransferring = false;
      return;
    }

    const ch = this._getFileChannel();
    if (!ch) {
      this.isTransferring = false;
      return;
    }

    this.isTransferring = true;
    const item = this.fileQueue.shift();
    const fileId = 'f-' + Utils.generateId();

    // Send FILE_START on the SAME ordered channel as chunks so order is strictly guaranteed
    const headerStr = Protocol.createFileHeader(item.file, fileId, item.bId, item.bTot);
    ch.send(headerStr);
    this.metrics.txBytes += headerStr.length;

    this.app.onFileTransferStart(fileId, item.file.name, item.file.size, true, item.bId, item.file);

    const chunkSize = this._getOptimalChunkSize();
    const READ_SLAB_SIZE = 2 * 1024 * 1024; // 2 MB disk read-ahead slab
    const HIGH_WATER_MARK = 4 * 1024 * 1024; // 4 MB SCTP send buffer target
    const LOW_WATER_MARK = 1 * 1024 * 1024;  // 1 MB wake-up threshold
    ch.bufferedAmountLowThreshold = LOW_WATER_MARK;

    let offset = 0;
    const totalSize = item.file.size;
    const startTime = performance.now();
    let lastUiUpdate = 0;
    let errored = false;

    this.activeTransfer = { id: fileId, aborted: false };

    while (offset < totalSize && !this.activeTransfer.aborted && !this._destroyed) {
      if (ch.readyState !== 'open') {
        errored = true;
        break;
      }

      // Read a 2 MB slab in one disk I/O call instead of per-chunk async reads
      const slabEnd = Math.min(offset + READ_SLAB_SIZE, totalSize);
      let slabBuffer;
      try {
        slabBuffer = await item.file.slice(offset, slabEnd).arrayBuffer();
      } catch (err) {
        console.error('File read error:', err);
        errored = true;
        break;
      }

      const slabView = new Uint8Array(slabBuffer);
      let slabPos = 0;

      while (slabPos < slabView.byteLength && !this.activeTransfer.aborted && !this._destroyed) {
        if (ch.readyState !== 'open') {
          errored = true;
          break;
        }

        if (ch.bufferedAmount >= HIGH_WATER_MARK) {
          await this._waitForBufferDrain(ch, LOW_WATER_MARK);
          if (this.activeTransfer.aborted || ch.readyState !== 'open' || this._destroyed) break;
        }

        const sliceEnd = Math.min(slabPos + chunkSize, slabView.byteLength);
        const sub = slabView.subarray(slabPos, sliceEnd);

        try {
          ch.send(sub);
          this.metrics.txBytes += sub.byteLength;
          offset += sub.byteLength;
          slabPos = sliceEnd;
        } catch (err) {
          // If buffer transiently overflowed, wait for drain and retry once
          if (err && (err.name === 'OperationError' || err.name === 'QuotaExceededError')) {
            await this._waitForBufferDrain(ch, LOW_WATER_MARK);
            continue;
          }
          console.error('Transmission error:', err);
          errored = true;
          break;
        }

        // Throttle progress UI updates to ~16fps to keep main thread blazing fast
        const now = performance.now();
        if (now - lastUiUpdate >= 65 || offset >= totalSize) {
          lastUiUpdate = now;
          const elapsedSec = Math.max((now - startTime) / 1000, 0.05);
          const speed = offset / elapsedSec;
          const eta = speed > 0 ? (totalSize - offset) / speed : 0;
          const pct = totalSize > 0 ? (offset / totalSize) * 100 : 100;
          this.app.onFileTransferProgress(fileId, pct, speed, eta);
        }
      }
    }

    const cancelled = this.activeTransfer.aborted || errored;

    if (ch.readyState === 'open') {
      const endPayload = JSON.stringify({
        v: Protocol.VERSION,
        type: cancelled ? Protocol.TYPES.FILE_CANCEL : Protocol.TYPES.FILE_END,
        id: fileId
      });
      // Send cancel immediately on main control channel too so peer stops right away
      if (cancelled && ch !== this.dc && this.dc && this.dc.readyState === 'open') {
        this.sendPayload(endPayload);
      }
      ch.send(endPayload);
      this.metrics.txBytes += endPayload.length;
    }

    this.app.onFileTransferComplete(fileId, null, !cancelled);

    // Wait for peer FILE_ACK (with a safety timeout so queue never wedges)
    clearTimeout(this._ackTimer);
    if (this._destroyed || ch.readyState !== 'open') {
      this.activeTransfer = null;
      this.isTransferring = false;
      return;
    }
    this._ackTimer = setTimeout(() => {
      if (this.activeTransfer && this.activeTransfer.id === fileId) {
        this.activeTransfer = null;
        this.processFileQueue();
      }
    }, 15000);
  }

  onFileAck(id) {
    if (this.activeTransfer && this.activeTransfer.id === id) {
      clearTimeout(this._ackTimer);
      this.activeTransfer = null;
      this.processFileQueue();
    }
  }

  cancelActiveTransfer(fileId = null) {
    if (this.activeTransfer && (!fileId || this.activeTransfer.id === fileId)) {
      this.activeTransfer.aborted = true;
    }
  }

  getMetrics() {
    return this.metrics;
  }

  destroy() {
    this._destroyed = true;
    clearTimeout(this._disconnectTimer);
    clearTimeout(this._ackTimer);
    this.fileQueue = [];
    this.isTransferring = false;
    this.activeTransfer = null;
    if (this.fileDc) {
      try { this.fileDc.close(); } catch (e) {}
      this.fileDc = null;
    }
    if (this.dc) {
      try { this.dc.close(); } catch (e) {}
      this.dc = null;
    }
    if (this.pc) {
      try { this.pc.close(); } catch (e) {}
      this.pc = null;
    }
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
  }
}
