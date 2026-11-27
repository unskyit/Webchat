// protocol.js - Data validation, formatting, and constants (v16)

const Protocol = {
  VERSION: 2,
  MAX_MESSAGE_LENGTH: 8192,
  SIGNAL_EXPIRATION_MS: 5 * 60 * 1000,

  TYPES: {
    HELLO: 'hello',
    HELLO_SYNC: 'hello_sync',
    CHAT: 'chat',
    GHOST: 'ghost',
    DRAW: 'draw_stroke',
    DRAW_UNDO: 'draw_undo',
    DRAW_CLEAR: 'draw_clear',
    DRAW_START: 'd_st',
    DRAW_PT: 'd_pt',
    DRAW_FINISH: 'd_end',
    FILE_START: 'file_start',
    FILE_CHUNK: 'file_chunk',
    FILE_END: 'file_end',
    FILE_CANCEL: 'file_cancel',
    FILE_ACK: 'file_ack',
    RECEIPT: 'receipt',
    SCREEN_OFFER: 'screen_offer',
    SCREEN_ANSWER: 'screen_answer',
    SCREEN_STOP: 'screen_stop',
    // Live Screen Annotations (normalized 0..1 coordinates)
    ANNOT_START: 'annot_st',
    ANNOT_PT: 'annot_pt',
    ANNOT_END: 'annot_end',
    ANNOT_UNDO: 'annot_undo',
    ANNOT_CLEAR: 'annot_clear',
    // Audio-Only Voice Calling (strictly no video)
    CALL_INVITE: 'call_invite',
    CALL_ACCEPT: 'call_accept',
    CALL_REJECT: 'call_reject',
    CALL_END: 'call_end',
    CALL_OFFER: 'call_offer',
    CALL_ANSWER: 'call_answer',
    CALL_MUTE: 'call_mute',
    BATTERY_REQ: 'bat_req',
    BATTERY_RES: 'bat_res',
    WARN_DISCONNECT: 'warn_dc',
    CANCEL_DISCONNECT: 'cancel_dc'
  },

  createSignal: (type, sessionId, sdp, fromId = null) => {
    const payload = { v: Protocol.VERSION, t: type, i: sessionId, ts: Date.now(), s: sdp };
    if (fromId) payload.f = fromId;
    return JSON.stringify(payload);
  },

  validateSignal: (jsonStr, expectedType, maxAgeMs = Protocol.SIGNAL_EXPIRATION_MS) => {
    try {
      if (!jsonStr) return null;
      const d = JSON.parse(jsonStr);
      return d &&
        d.v === Protocol.VERSION &&
        d.t === expectedType &&
        typeof d.ts === 'number' &&
        Date.now() - d.ts <= maxAgeMs &&
        d.s &&
        d.s.sdp
        ? d
        : null;
    } catch (e) {
      return null;
    }
  },

  createHello: (deviceId, name, pairKey = null) =>
    JSON.stringify({
      v: Protocol.VERSION,
      type: Protocol.TYPES.HELLO,
      deviceId: String(deviceId || '').slice(0, 64),
      name: String(name || 'Peer').slice(0, 48),
      pairKey: pairKey ? String(pairKey).slice(0, 128) : null
    }),

  createHelloSync: (deviceId, pairKey) =>
    JSON.stringify({
      v: Protocol.VERSION,
      type: Protocol.TYPES.HELLO_SYNC,
      deviceId: String(deviceId || '').slice(0, 64),
      pairKey: pairKey ? String(pairKey).slice(0, 128) : null
    }),

  createChatMessage: (text, replyTo = null) =>
    JSON.stringify({
      v: Protocol.VERSION,
      type: Protocol.TYPES.CHAT,
      id: Utils.generateId(),
      text: text.slice(0, Protocol.MAX_MESSAGE_LENGTH),
      reply: replyTo ? { id: replyTo.id, text: String(replyTo.text || '').slice(0, 200) } : null,
      ts: Date.now()
    }),

  createGhostTyping: (text, isTyping) =>
    JSON.stringify({
      v: Protocol.VERSION,
      type: Protocol.TYPES.GHOST,
      text: text.slice(0, 500),
      active: Boolean(isTyping)
    }),

  createDrawCommand: (type) => JSON.stringify({ v: Protocol.VERSION, type }),

  createAnnotCommand: (type, data = {}) =>
    JSON.stringify({ v: Protocol.VERSION, type, ...data }),

  createCallCommand: (type, data = {}) =>
    JSON.stringify({ v: Protocol.VERSION, type, ...data }),

  createFileHeader: (file, id, bId, bTot) =>
    JSON.stringify({
      v: Protocol.VERSION,
      type: Protocol.TYPES.FILE_START,
      id,
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      bId,
      bTot
    }),

  createReceipt: (msgId, status) =>
    JSON.stringify({ v: Protocol.VERSION, type: Protocol.TYPES.RECEIPT, id: msgId, status }),

  parsePayload: (str) => {
    try {
      const d = JSON.parse(str);
      return d && d.v === Protocol.VERSION ? d : null;
    } catch (e) {
      return null;
    }
  }
};
