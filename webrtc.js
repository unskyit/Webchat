// webrtc.js - High-Speed Dual-Channel WebRTC P2P Engine (v16: Video-Only Screen Share + Audio-Only Voice Call)

class P2PConnection {
  constructor(appController) {
    this.pc = null;
    this.dc = null;       // Main control / chat / draw / annotation / call signaling channel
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

    // Screen sharing (strictly video-only, NO audio)
    this.screenStream = null;
    this.screenSender = null;

    // Voice calling (strictly audio-only, NO video)
    this.voiceStream = null;
    this.voiceSender = null;

    // Serialized renegotiation queue to prevent SDP glare between screen share & voice call
    this._renegotiateQueue = Promise.resolve();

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

    // Properly route video (screen share) vs audio (voice call) tracks
    this.pc.ontrack = (event) => {
      if (this._destroyed) return;
      const track = event.track;
      const stream = (event.streams && event.streams[0]) || new MediaStream([track]);
      if (track.kind === 'video') {
        if (this.app.onScreenCastReceived) {
          this.app.onScreenCastReceived(stream);
        }
        track.onended = () => {
          if (this.app.onScreenCastStopped) this.app.onScreenCastStopped();
        };
      } else if (track.kind === 'audio') {
        if (this.app.onVoiceTrackReceived) {
          this.app.onVoiceTrackReceived(stream);
        }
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

  async _awaitIce(timeoutMs = 3000) {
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
      setTimeout(finish, timeoutMs);
    });
  }

  async generateOffer(fromId = null) {
    this._initPC();
    const mainChannel = this.pc.createDataChannel('main', { ordered: true });
    this._setupDataChannel(mainChannel);
    const fileChannel = this.pc.createDataChannel('file', { ordered: true });
    this._setupDataChannel(fileChannel);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this._awaitIce(2800);
    return Protocol.createSignal('offer', this.sessionId, this.pc.localDescription, fromId);
  }

  async acceptOfferAndGenerateAnswer(offerSignal, fromId = null) {
    this.sessionId = offerSignal.i;
    this._initPC();
    this.pc.ondatachannel = (e) => this._setupDataChannel(e.channel);
    await this.pc.setRemoteDescription(new RTCSessionDescription(offerSignal.s));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this._awaitIce(2800);
    return Protocol.createSignal('answer', this.sessionId, this.pc.localDescription, fromId);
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

  _enqueueRenegotiation(fn) {
    this._renegotiateQueue = this._renegotiateQueue
      .then(() => fn())
      .catch((err) => console.warn('Renegotiation error:', err));
    return this._renegotiateQueue;
  }

  async _sendRenegotiationOffer(offerType) {
    if (!this.pc || this._destroyed) return;
    // Wait briefly if signalingState isn't stable yet
    let tries = 0;
    while (this.pc && this.pc.signalingState !== 'stable' && tries < 20) {
      await new Promise((r) => setTimeout(r, 100));
      tries++;
    }
    if (!this.pc || this._destroyed) return;
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.sendPayload(
      JSON.stringify({ v: Protocol.VERSION, type: offerType, sdp: this.pc.localDescription })
    );
  }

  async _handleRenegotiationOffer(sdp, answerType) {
    if (!this.pc || this._destroyed) return;
    // Handle polite rollback if glare occurs
    if (this.pc.signalingState !== 'stable') {
      try {
        await this.pc.setLocalDescription({ type: 'rollback' });
      } catch (e) {}
    }
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.sendPayload(
      JSON.stringify({ v: Protocol.VERSION, type: answerType, sdp: this.pc.localDescription })
    );
  }

  async _handleRenegotiationAnswer(sdp) {
    if (!this.pc || this._destroyed) return;
    if (this.pc.signalingState === 'have-local-offer') {
      await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    }
  }

  // =========================================================================
  // Screen Sharing (Strictly Video-Only, ZERO Audio, Optimized Bitrate)
  // =========================================================================

  async toggleScreenCasting() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      this.app.showAlert('Screen sharing is not supported on this device or browser.', 'Unsupported');
      return;
    }

    if (this.screenStream) {
      await this.stopScreenCasting(true);
      return;
    }

    try {
      // Strictly audio: false so screen sharing NEVER captures or sends audio
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always',
          frameRate: { ideal: 30, max: 30 }
        },
        audio: false
      });

      // Safety guard: stop and remove any audio track if a browser ignored audio:false
      stream.getAudioTracks().forEach((t) => {
        try { t.stop(); } catch (e) {}
        try { stream.removeTrack(t); } catch (e) {}
      });

      const track = stream.getVideoTracks()[0];
      if (!track) return;

      // Optimize for crisp text/UI detail on screen shares
      try {
        if ('contentHint' in track) track.contentHint = 'detail';
      } catch (e) {}

      this.screenStream = stream;
      track.onended = () => {
        if (this.screenStream) this.stopScreenCasting(true);
      };

      await this._enqueueRenegotiation(async () => {
        if (!this.pc || !this.screenStream) return;
        this.screenSender = this.pc.addTrack(track, this.screenStream);
        // Optimize video bitrate for crisp, low-latency desktop text
        try {
          const params = this.screenSender.getParameters();
          if (!params.encodings) params.encodings = [{}];
          params.encodings[0].maxBitrate = 2500000; // 2.5 Mbps cap for smooth clarity
          params.degradationPreference = 'maintain-resolution';
          await this.screenSender.setParameters(params);
        } catch (e) {}
        await this._sendRenegotiationOffer(Protocol.TYPES.SCREEN_OFFER);
      });

      if (this.app.onLocalScreenCastState) this.app.onLocalScreenCastState(true, this.screenStream);
    } catch (e) {
      console.warn('Screen casting failed or cancelled:', e);
    }
  }

  async stopScreenCasting(notifyPeer = true) {
    if (!this.screenStream && !this.screenSender) return;
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (e) {}
      });
      this.screenStream = null;
    }
    if (this.screenSender && this.pc) {
      const sender = this.screenSender;
      this.screenSender = null;
      await this._enqueueRenegotiation(async () => {
        if (!this.pc || this._destroyed) return;
        try {
          this.pc.removeTrack(sender);
          await this._sendRenegotiationOffer(Protocol.TYPES.SCREEN_OFFER);
        } catch (e) {}
      });
    }
    if (notifyPeer) {
      this.sendPayload(JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.SCREEN_STOP }));
    }
    if (this.app.onLocalScreenCastState) this.app.onLocalScreenCastState(false, null);
  }

  async handleScreenSignal(msg) {
    if (!this.pc || this._destroyed) return;
    if (msg.type === Protocol.TYPES.SCREEN_OFFER) {
      await this._enqueueRenegotiation(() =>
        this._handleRenegotiationOffer(msg.sdp, Protocol.TYPES.SCREEN_ANSWER)
      );
    } else if (msg.type === Protocol.TYPES.SCREEN_ANSWER) {
      await this._enqueueRenegotiation(() => this._handleRenegotiationAnswer(msg.sdp));
    } else if (msg.type === Protocol.TYPES.SCREEN_STOP) {
      if (this.app.onScreenCastStopped) this.app.onScreenCastStopped();
    }
  }

  // =========================================================================
  // Audio-Only Voice Calling (Strictly NO Video, Clean Mic Teardown)
  // =========================================================================

  async startVoiceAudio() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone is not supported on this browser or device.');
    }
    if (this.voiceStream) return true;

    // Strictly audio-only, video: false
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    });

    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('No microphone audio track available.');
    }

    this.voiceStream = stream;
    await this._enqueueRenegotiation(async () => {
      if (!this.pc || !this.voiceStream || this._destroyed) return;
      this.voiceSender = this.pc.addTrack(audioTrack, this.voiceStream);
      try {
        const params = this.voiceSender.getParameters();
        if (!params.encodings) params.encodings = [{}];
        params.encodings[0].maxBitrate = 64000; // Crisp Opus voice at 64 kbps
        await this.voiceSender.setParameters(params);
      } catch (e) {}
      await this._sendRenegotiationOffer(Protocol.TYPES.CALL_OFFER);
    });
    return true;
  }

  setVoiceMuted(muted) {
    if (!this.voiceStream) return;
    this.voiceStream.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
  }

  async stopVoiceAudio(renegotiate = true) {
    if (this.voiceStream) {
      this.voiceStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (e) {}
      });
      this.voiceStream = null;
    }
    if (this.voiceSender && this.pc) {
      const sender = this.voiceSender;
      this.voiceSender = null;
      if (renegotiate && !this._destroyed) {
        await this._enqueueRenegotiation(async () => {
          if (!this.pc || this._destroyed) return;
          try {
            this.pc.removeTrack(sender);
            await this._sendRenegotiationOffer(Protocol.TYPES.CALL_OFFER);
          } catch (e) {}
        });
      }
    }
  }

  async handleCallSdpSignal(msg) {
    if (!this.pc || this._destroyed) return;
    if (msg.type === Protocol.TYPES.CALL_OFFER) {
      await this._enqueueRenegotiation(() =>
        this._handleRenegotiationOffer(msg.sdp, Protocol.TYPES.CALL_ANSWER)
      );
    } else if (msg.type === Protocol.TYPES.CALL_ANSWER) {
      await this._enqueueRenegotiation(() => this._handleRenegotiationAnswer(msg.sdp));
    }
  }

  // =========================================================================
  // High-Speed File Transfer Queue
  // =========================================================================

  _getFileChannel() {
    if (this.fileDc && this.fileDc.readyState === 'open') return this.fileDc;
    if (this.dc && this.dc.readyState === 'open') return this.dc;
    return null;
  }

  _getOptimalChunkSize() {
    const sctpMax = this.pc && this.pc.sctp && this.pc.sctp.maxMessageSize;
    if (sctpMax && Number.isFinite(sctpMax) && sctpMax >= 16384) {
      return Math.min(sctpMax, 131072);
    }
    return 65536;
  }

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
      const fallbackTimer = setTimeout(() => {
        if (!settled) {
          if (channel.readyState !== 'open' || channel.bufferedAmount <= lowWaterMark) {
            done();
          } else {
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

    const headerStr = Protocol.createFileHeader(item.file, fileId, item.bId, item.bTot);
    ch.send(headerStr);
    this.metrics.txBytes += headerStr.length;

    this.app.onFileTransferStart(fileId, item.file.name, item.file.size, true, item.bId, item.file);

    const chunkSize = this._getOptimalChunkSize();
    const READ_SLAB_SIZE = 2 * 1024 * 1024;
    const HIGH_WATER_MARK = 4 * 1024 * 1024;
    const LOW_WATER_MARK = 1 * 1024 * 1024;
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
          if (err && (err.name === 'OperationError' || err.name === 'QuotaExceededError')) {
            await this._waitForBufferDrain(ch, LOW_WATER_MARK);
            continue;
          }
          console.error('Transmission error:', err);
          errored = true;
          break;
        }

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
      if (cancelled && ch !== this.dc && this.dc && this.dc.readyState === 'open') {
        this.sendPayload(endPayload);
      }
      ch.send(endPayload);
      this.metrics.txBytes += endPayload.length;
    }

    this.app.onFileTransferComplete(fileId, null, !cancelled);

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
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (e) {}
      });
      this.screenStream = null;
      this.screenSender = null;
    }
    if (this.voiceStream) {
      this.voiceStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (e) {}
      });
      this.voiceStream = null;
      this.voiceSender = null;
    }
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
  }
}
