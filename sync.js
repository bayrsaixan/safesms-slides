/* ============================================================================
 * SafeSMS-MN Real-Time Multi-Presenter Live Sync Engine (Zero-Dependency)
 * Primary: Private Supabase Realtime Broadcast + Presence (Port 443 WSS!)
 * Fallback: EMQX WSS -> HiveMQ WSS + same-device BroadcastChannel
 * Supports: 5 Co-Presenters (Phone/Laptop + Private Timer) + Unlimited Viewers
 * ============================================================================ */
(() => {
  'use strict';

  // Private Supabase Realtime endpoint (Port 443 WSS · Singapore ap-southeast-1 · Public publishable key)
  const SUPABASE_CFG = {
    url: 'https://mrrjfliwxiutqhgtgcrw.supabase.co',
    publishableKey: 'sb_publishable_gT08B9mnHEEPaQ_b88CY-g_u2Cf1b-H',
  };

  const TRANSPORTS = [
    { id: 'supabase', kind: 'supabase', name: 'Supabase Realtime (443)' },
    { id: 'emqx', kind: 'mqtt', name: 'EMQX WSS (нөөц)', url: 'wss://broker.emqx.io:8084/mqtt' },
    { id: 'hivemq', kind: 'mqtt', name: 'HiveMQ WSS (нөөц)', url: 'wss://broker.hivemq.com:8884/mqtt' },
  ];

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  /* ---------- Synchronous Pure-JS SHA-256 (works on HTTPS & file:///) ---------- */
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256Hex(str) {
    const bytes = enc.encode(String(str));
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
  }

  function cleanRoom(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  }

  function cleanPin(raw) {
    return String(raw || '').trim().replace(/\s+/g, '').slice(0, 12);
  }

  function computeVerifier(room, pin) {
    return sha256Hex(`safesms-sync-v1:${cleanRoom(room)}:${cleanPin(pin)}`).slice(0, 12);
  }

  function randomRoomCode() {
    return `SMS-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  /* ---------- Transport 1: Pure-JS Supabase Realtime (Phoenix Channels WSS Port 443) ---------- */
  class MiniSupabaseRealtime {
    constructor(cfg, opts) {
      this.cfg = cfg;
      this.channelTopic = `realtime:${opts.channelName}`;
      this.clientId = opts.clientId;
      this.onConnect = opts.onConnect || (() => {});
      this.onEvent = opts.onEvent || (() => {});
      this.onPresenceSync = opts.onPresenceSync || (() => {});
      this.onClose = opts.onClose || (() => {});
      this.ws = null;
      this.connected = false;
      this.closed = false;
      this.ref = 1;
      this.joinRef = null;
      this.hbTimer = null;
      this.connectTimer = null;
      this.presenceState = {};
    }

    open(timeoutMs = 6500) {
      const key = this.cfg.publishableKey || this.cfg.anonKey;
      const wsBase = this.cfg.url.replace(/^http/, 'ws').replace(/\/$/, '');
      const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`;
      try {
        this.ws = new WebSocket(wsUrl);
      } catch (err) {
        this.onClose(err);
        return;
      }

      this.connectTimer = setTimeout(() => {
        if (!this.connected && !this.closed) this.close(true);
      }, timeoutMs);

      this.ws.onopen = () => {
        if (this.closed) return;
        this.joinRef = String(this.ref++);
        this._send({
          topic: this.channelTopic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false, ack: false },
              presence: { key: this.clientId },
            },
          },
          ref: this.joinRef,
        });
        this.hbTimer = setInterval(() => {
          this._send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(this.ref++) });
        }, 25000);
      };

      this.ws.onmessage = (ev) => {
        if (this.closed || typeof ev.data !== 'string') return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }

        if (msg.event === 'phx_reply' && msg.ref === this.joinRef) {
          clearTimeout(this.connectTimer);
          if (msg.payload && msg.payload.status === 'ok') {
            this.connected = true;
            this.onConnect();
          } else {
            this.close(true);
          }
          return;
        }

        if (msg.topic !== this.channelTopic) return;

        if (msg.event === 'broadcast' && msg.payload) {
          this.onEvent(msg.payload.event, msg.payload.payload);
        } else if (msg.event === 'presence_state' && msg.payload) {
          this.presenceState = msg.payload || {};
          this.onPresenceSync(this.presenceState);
        } else if (msg.event === 'presence_diff' && msg.payload) {
          const joins = msg.payload.joins || {};
          const leaves = msg.payload.leaves || {};
          for (const k of Object.keys(joins)) this.presenceState[k] = joins[k];
          for (const k of Object.keys(leaves)) delete this.presenceState[k];
          this.onPresenceSync(this.presenceState);
        }
      };

      this.ws.onerror = () => {};

      this.ws.onclose = () => {
        this._cleanupTimers();
        const wasClosed = this.closed;
        this.connected = false;
        if (!wasClosed) {
          this.closed = true;
          this.onClose();
        }
      };
    }

    _send(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
      }
    }

    broadcast(event, payload) {
      if (!this.connected) return;
      this._send({
        topic: this.channelTopic,
        event: 'broadcast',
        payload: { type: 'broadcast', event, payload },
        ref: String(this.ref++),
      });
    }

    trackPresence(meta) {
      if (!this.connected) return;
      this._send({
        topic: this.channelTopic,
        event: 'presence',
        payload: { type: 'presence', event: 'track', payload: meta },
        ref: String(this.ref++),
      });
    }

    _cleanupTimers() {
      clearTimeout(this.connectTimer);
      clearInterval(this.hbTimer);
      this.connectTimer = null;
      this.hbTimer = null;
    }

    close(triggerCallback = false) {
      this._cleanupTimers();
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this._send({ topic: this.channelTopic, event: 'phx_leave', payload: {}, ref: String(this.ref++) });
        } catch (_) {}
      }
      this.connected = false;
      this.closed = true;
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      if (triggerCallback) this.onClose();
    }
  }

  /* ---------- Transport 2 (Fallback): Pure-JS MQTT 3.1.1 over WSS ---------- */
  function encodeVarLen(len) {
    const out = [];
    let n = len;
    do {
      let byte = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) byte |= 0x80;
      out.push(byte);
    } while (n > 0);
    return out;
  }

  function encodeUtf8Field(str) {
    const b = enc.encode(str);
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xFF;
    out[1] = b.length & 0xFF;
    out.set(b, 2);
    return out;
  }

  function concatBytes(parts) {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }

  function buildMqttPacket(typeFlags, bodyParts) {
    const body = concatBytes(bodyParts);
    return concatBytes([new Uint8Array([typeFlags]), new Uint8Array(encodeVarLen(body.length)), body]);
  }

  class MiniMqtt {
    constructor(url, opts) {
      this.url = url;
      this.clientId = opts.clientId;
      this.willTopic = opts.willTopic || null;
      this.willPayload = opts.willPayload || '';
      this.keepAlive = opts.keepAlive || 25;
      this.onConnect = opts.onConnect || (() => {});
      this.onMessage = opts.onMessage || (() => {});
      this.onClose = opts.onClose || (() => {});
      this.ws = null;
      this.connected = false;
      this.closed = false;
      this.packetId = 1;
      this.rxBuf = new Uint8Array(0);
      this.pingTimer = null;
      this.connectTimer = null;
    }

    open(timeoutMs = 5500) {
      try {
        this.ws = new WebSocket(this.url, ['mqtt']);
        this.ws.binaryType = 'arraybuffer';
      } catch (err) {
        this.onClose(err);
        return;
      }

      this.connectTimer = setTimeout(() => {
        if (!this.connected && !this.closed) this.close(true);
      }, timeoutMs);

      this.ws.onopen = () => {
        if (this.closed) return;
        const hasWill = Boolean(this.willTopic);
        const flags = 0x02 | (hasWill ? 0x24 : 0x00);
        const varHdr = new Uint8Array([
          0x00, 0x04, 0x4D, 0x51, 0x54, 0x54,
          0x04, flags,
          (this.keepAlive >> 8) & 0xFF, this.keepAlive & 0xFF,
        ]);
        const payload = [encodeUtf8Field(this.clientId)];
        if (hasWill) {
          payload.push(encodeUtf8Field(this.willTopic));
          payload.push(encodeUtf8Field(this.willPayload));
        }
        this._send(buildMqttPacket(0x10, [varHdr, ...payload]));
      };

      this.ws.onmessage = (ev) => {
        if (this.closed || !(ev.data instanceof ArrayBuffer)) return;
        const chunk = new Uint8Array(ev.data);
        this.rxBuf = this.rxBuf.length ? concatBytes([this.rxBuf, chunk]) : chunk;
        this._drain();
      };

      this.ws.onerror = () => {};

      this.ws.onclose = () => {
        this._cleanupTimers();
        const wasClosed = this.closed;
        this.connected = false;
        if (!wasClosed) { this.closed = true; this.onClose(); }
      };
    }

    _send(bytes) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(bytes);
    }

    _drain() {
      while (this.rxBuf.length >= 2) {
        const hdr = this.rxBuf[0];
        let mult = 1, remLen = 0, idx = 1, done = false;
        while (idx < this.rxBuf.length && idx <= 4) {
          const b = this.rxBuf[idx++];
          remLen += (b & 0x7F) * mult;
          if ((b & 0x80) === 0) { done = true; break; }
          mult *= 128;
        }
        if (!done) return;
        const total = idx + remLen;
        if (this.rxBuf.length < total) return;
        const body = this.rxBuf.subarray(idx, total);
        this.rxBuf = total < this.rxBuf.length ? this.rxBuf.slice(total) : new Uint8Array(0);
        this._handlePacket(hdr, body);
      }
    }

    _handlePacket(hdr, body) {
      const type = hdr >> 4;
      if (type === 2) {
        clearTimeout(this.connectTimer);
        if (body.length >= 2 && body[1] === 0) {
          this.connected = true;
          this.pingTimer = setInterval(() => {
            if (this.connected) this._send(new Uint8Array([0xC0, 0x00]));
          }, Math.max(10, this.keepAlive - 5) * 1000);
          this.onConnect();
        } else {
          this.close(true);
        }
      } else if (type === 3) {
        if (body.length < 2) return;
        const topicLen = (body[0] << 8) | body[1];
        const topicEnd = 2 + topicLen;
        if (topicEnd > body.length) return;
        const topic = dec.decode(body.subarray(2, topicEnd));
        const qos = (hdr >> 1) & 0x03;
        const payload = dec.decode(body.subarray(topicEnd + (qos > 0 ? 2 : 0)));
        this.onMessage(topic, payload);
      }
    }

    subscribe(topics) {
      if (!this.connected) return;
      const pid = this.packetId++;
      if (this.packetId > 65000) this.packetId = 1;
      const parts = [new Uint8Array([(pid >> 8) & 0xFF, pid & 0xFF])];
      for (const t of topics) { parts.push(encodeUtf8Field(t)); parts.push(new Uint8Array([0x00])); }
      this._send(buildMqttPacket(0x82, parts));
    }

    publish(topic, payloadStr, retain = false) {
      if (!this.connected) return;
      this._send(buildMqttPacket(0x30 | (retain ? 0x01 : 0x00), [encodeUtf8Field(topic), enc.encode(payloadStr)]));
    }

    _cleanupTimers() {
      clearTimeout(this.connectTimer);
      clearInterval(this.pingTimer);
      this.connectTimer = null;
      this.pingTimer = null;
    }

    close(triggerCallback = false) {
      this._cleanupTimers();
      if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(new Uint8Array([0xE0, 0x00])); } catch (_) {}
      }
      this.connected = false;
      this.closed = true;
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      if (triggerCallback) this.onClose();
    }
  }

  /* ---------- Unified Multi-Presenter Sync Controller ---------- */
  const CLIENT_ID = 'c_' + Math.random().toString(36).slice(2, 10);

  const SYNC = {
    active: false,
    status: 'offline',
    room: '',
    verifier: '',
    pin: '',
    role: 'viewer',
    name: '',
    transportIdx: 0,
    brokerName: '',
    clientId: CLIENT_ID,
    conn: null,
    connKind: '',
    bc: null,
    peers: new Map(),
    lastSeq: 0,
    lastState: null,
    stateProvider: null,
    heartbeatTimer: null,
    reconnectTimer: null,
    listeners: { state: [], status: [], peers: [], note: [] },

    on(event, fn) {
      if (this.listeners[event]) this.listeners[event].push(fn);
    },

    setStateProvider(fn) {
      this.stateProvider = fn;
    },

    _emit(event, data) {
      (this.listeners[event] || []).forEach((fn) => {
        try { fn(data); } catch (e) { console.error('[SafeSMSSync]', e); }
      });
    },

    _baseTopic() {
      return `safesms-deck-v1/${this.room}/${this.verifier}`;
    },

    _channelName() {
      return `safesms-${this.room}-${this.verifier}`.toLowerCase();
    },

    _setStatus(st) {
      this.status = st;
      this._emit('status', this.getInfo());
    },

    getInfo() {
      const now = Date.now();
      const hosts = [];
      let viewerCount = 0;
      for (const [cid, p] of this.peers.entries()) {
        if (now - (p.ts || 0) > 95000 && this.connKind !== 'supabase') {
          this.peers.delete(cid);
          continue;
        }
        if (p.role === 'host') hosts.push(p.name || 'Илтгэгч');
        else viewerCount++;
      }
      return {
        active: this.active,
        status: this.status,
        room: this.room,
        verifier: this.verifier,
        pin: this.pin,
        role: this.role,
        name: this.name,
        brokerName: this.brokerName,
        totalPeers: Math.max(this.active ? 1 : 0, hosts.length + viewerCount),
        hosts,
        viewerCount,
      };
    },

    connect(opts) {
      this.disconnect(true);
      const room = cleanRoom(opts.room);
      const pin = cleanPin(opts.pin || '');
      const verifier = opts.verifier ? String(opts.verifier).trim() : computeVerifier(room, pin);
      if (!room || !verifier) return false;

      this.active = true;
      this.room = room;
      this.pin = pin;
      this.verifier = verifier;
      this.role = opts.role === 'host' ? 'host' : 'viewer';
      this.name = String(opts.name || '').trim().slice(0, 24) || (this.role === 'host' ? 'Илтгэгч' : 'Үзэгч');
      this.transportIdx = opts.broker === 'emqx' ? 1 : opts.broker === 'hivemq' ? 2 : 0;
      this.lastSeq = 0;
      this.peers.clear();
      this.peers.set(CLIENT_ID, { name: this.name, role: this.role, ts: Date.now() });

      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.bc = new BroadcastChannel(`safesms-sync:${room}:${verifier}`);
          this.bc.onmessage = (ev) => {
            const msg = ev.data;
            if (!msg || msg.cid === CLIENT_ID) return;
            if (msg.kind === 'state') this._ingestState(msg.payload);
            else if (msg.kind === 'presence') this._ingestPresence(msg.cid, msg.payload);
            else if (msg.kind === 'hello') this._handleHello(msg.cid, msg.payload);
            else if (msg.kind === 'note') this._emit('note', msg.payload);
          };
        } catch (_) {}
      }

      this._setStatus('connecting');
      this._openTransport();

      this.heartbeatTimer = setInterval(() => {
        if (this.active) this._publishPresence();
        this._emit('peers', this.getInfo());
      }, 28000);

      return true;
    },

    _openTransport() {
      if (!this.active) return;
      clearTimeout(this.reconnectTimer);
      const tr = TRANSPORTS[this.transportIdx % TRANSPORTS.length];
      this.brokerName = tr.name;
      this.connKind = tr.kind;

      if (tr.kind === 'supabase') {
        const sb = new MiniSupabaseRealtime(SUPABASE_CFG, {
          channelName: this._channelName(),
          clientId: CLIENT_ID,
          onConnect: () => {
            if (!this.active || this.conn !== sb) return;
            this._setStatus('connected');
            sb.trackPresence({ name: this.name, role: this.role, ts: Date.now() });
            setTimeout(() => {
              if (!this.active || this.conn !== sb || !sb.connected) return;
              this._publishHello();
              if (this.role === 'host' && this.lastState && this.lastState.cid === CLIENT_ID) {
                sb.broadcast('state', this.lastState);
              }
            }, 120);
          },
          onEvent: (event, payload) => {
            if (!this.active || this.conn !== sb || !payload) return;
            if (event === 'state') this._ingestState(payload);
            else if (event === 'hello') this._handleHello(payload.cid, payload);
            else if (event === 'p') this._ingestPresence(payload.cid, payload);
            else if (event === 'note') this._emit('note', payload);
            else if (event === 'bye' && payload.cid) {
              this.peers.delete(payload.cid);
              this._emit('peers', this.getInfo());
            }
          },
          onPresenceSync: (stateMap) => {
            if (!this.active || this.conn !== sb) return;
            const next = new Map();
            next.set(CLIENT_ID, { name: this.name, role: this.role, ts: Date.now() });
            for (const [cid, entry] of Object.entries(stateMap || {})) {
              const metas = entry && Array.isArray(entry.metas) ? entry.metas : [];
              if (!metas.length) continue;
              const m = metas[metas.length - 1];
              next.set(cid, { name: m.name || 'Гишүүн', role: m.role || 'viewer', ts: Date.now() });
            }
            this.peers = next;
            this._emit('peers', this.getInfo());
          },
          onClose: () => {
            if (!this.active || this.conn !== sb) return;
            this.conn = null;
            this.transportIdx = (this.transportIdx + 1) % TRANSPORTS.length;
            this._setStatus('reconnecting');
            this.reconnectTimer = setTimeout(() => this._openTransport(), 1500);
          },
        });
        this.conn = sb;
        sb.open(6500);
        return;
      }

      // Fallback MQTT WSS
      const base = this._baseTopic();
      const mq = new MiniMqtt(tr.url, {
        clientId: `safesms_${CLIENT_ID}_${Math.floor(Math.random() * 999)}`,
        willTopic: `${base}/p/${CLIENT_ID}`,
        willPayload: '',
        keepAlive: 25,
        onConnect: () => {
          if (!this.active || this.conn !== mq) return;
          this._setStatus('connected');
          mq.subscribe([`${base}/state`, `${base}/p/+`, `${base}/hello`]);
          setTimeout(() => {
            if (!this.active || this.conn !== mq || !mq.connected) return;
            this._publishPresence();
            this._publishHello();
            if (this.role === 'host' && this.lastState && this.lastState.cid === CLIENT_ID) {
              mq.publish(`${base}/state`, JSON.stringify(this.lastState), false);
            }
          }, 120);
        },
        onMessage: (topic, payload) => {
          if (!this.active || this.conn !== mq) return;
          if (topic === `${base}/state`) {
            if (!payload) return;
            try { this._ingestState(JSON.parse(payload)); } catch (_) {}
          } else if (topic === `${base}/hello`) {
            if (!payload) return;
            try { const h = JSON.parse(payload); this._handleHello(h.cid, h); } catch (_) {}
          } else if (topic.startsWith(`${base}/p/`)) {
            const cid = topic.slice(`${base}/p/`.length);
            if (!payload) { this.peers.delete(cid); this._emit('peers', this.getInfo()); return; }
            try {
              const p = JSON.parse(payload);
              if (p.bye) { this.peers.delete(cid); this._emit('peers', this.getInfo()); return; }
              this._ingestPresence(cid, p);
            } catch (_) {}
          }
        },
        onClose: () => {
          if (!this.active || this.conn !== mq) return;
          this.conn = null;
          this.transportIdx = (this.transportIdx + 1) % TRANSPORTS.length;
          this._setStatus('reconnecting');
          this.reconnectTimer = setTimeout(() => this._openTransport(), 1800);
        },
      });
      this.conn = mq;
      mq.open(5500);
    },

    _publishHello() {
      const h = { cid: CLIENT_ID, name: this.name, role: this.role, ts: Date.now() };
      if (this.conn && this.conn.connected) {
        if (this.connKind === 'supabase') this.conn.broadcast('hello', h);
        else this.conn.publish(`${this._baseTopic()}/hello`, JSON.stringify(h), false);
      }
      if (this.bc) {
        try { this.bc.postMessage({ kind: 'hello', cid: CLIENT_ID, payload: h }); } catch (_) {}
      }
    },

    _handleHello(cid, h) {
      if (!cid || cid === CLIENT_ID) return;
      this._ingestPresence(cid, h);
      this._publishPresence();
      if (this.role === 'host') {
        const snap = this.lastState || (this.stateProvider ? Object.assign({}, this.stateProvider(), {
          v: 1,
          seq: Math.max(Date.now(), this.lastSeq + 1),
          cid: CLIENT_ID,
          by: this.name,
        }) : null);
        if (snap) {
          const reply = Object.assign({}, snap, {
            seq: Math.max(snap.seq || 0, this.lastSeq || Date.now()),
            cid: CLIENT_ID,
          });
          if (this.conn && this.conn.connected) {
            if (this.connKind === 'supabase') this.conn.broadcast('state', reply);
            else this.conn.publish(`${this._baseTopic()}/state`, JSON.stringify(reply), false);
          }
          if (this.bc) {
            try { this.bc.postMessage({ kind: 'state', cid: CLIENT_ID, payload: reply }); } catch (_) {}
          }
        }
      }
    },

    _publishPresence() {
      const p = { cid: CLIENT_ID, name: this.name, role: this.role, ts: Date.now() };
      this.peers.set(CLIENT_ID, p);
      if (this.conn && this.conn.connected) {
        if (this.connKind === 'supabase') {
          this.conn.trackPresence({ name: this.name, role: this.role, ts: Date.now() });
          this.conn.broadcast('p', p);
        } else {
          this.conn.publish(`${this._baseTopic()}/p/${CLIENT_ID}`, JSON.stringify(p), false);
        }
      }
      if (this.bc) {
        try { this.bc.postMessage({ kind: 'presence', cid: CLIENT_ID, payload: p }); } catch (_) {}
      }
    },

    _ingestPresence(cid, p) {
      if (!p || !cid) return;
      this.peers.set(cid, { name: p.name || 'Гишүүн', role: p.role || 'viewer', ts: p.ts || Date.now() });
      this._emit('peers', this.getInfo());
    },

    _ingestState(obj) {
      if (!obj || typeof obj !== 'object') return;
      if (obj.cid === CLIENT_ID) return;
      if (obj.seq && obj.seq <= this.lastSeq) return;
      if (obj.seq) this.lastSeq = obj.seq;
      this.lastState = obj;
      this._emit('state', obj);
    },

    publishState(snapshot) {
      if (!this.active || this.role !== 'host') return;
      const seq = Math.max(Date.now(), this.lastSeq + 1);
      this.lastSeq = seq;
      const msg = Object.assign({}, snapshot, {
        v: 1,
        seq,
        cid: CLIENT_ID,
        by: this.name,
      });
      this.lastState = msg;
      if (this.conn && this.conn.connected) {
        if (this.connKind === 'supabase') this.conn.broadcast('state', msg);
        else this.conn.publish(`${this._baseTopic()}/state`, JSON.stringify(msg), false);
      }
      if (this.bc) {
        try { this.bc.postMessage({ kind: 'state', cid: CLIENT_ID, payload: msg }); } catch (_) {}
      }
    },

    unlockHost(pin, name) {
      if (!this.active) return false;
      const expected = computeVerifier(this.room, pin);
      if (expected !== this.verifier) return false;
      this.pin = cleanPin(pin);
      this.role = 'host';
      if (name && name.trim()) this.name = name.trim().slice(0, 24);
      this._publishPresence();
      this._setStatus(this.status);
      this._emit('peers', this.getInfo());
      return true;
    },

    disconnect(silent = false) {
      clearInterval(this.heartbeatTimer);
      clearTimeout(this.reconnectTimer);
      this.heartbeatTimer = null;
      this.reconnectTimer = null;
      if (this.conn) {
        if (this.conn.connected && this.room && this.verifier) {
          if (this.connKind === 'supabase') this.conn.broadcast('bye', { cid: CLIENT_ID });
          else this.conn.publish(`${this._baseTopic()}/p/${CLIENT_ID}`, JSON.stringify({ bye: true }), false);
        }
        this.conn.close(false);
        this.conn = null;
      }
      if (this.bc) {
        try { this.bc.close(); } catch (_) {}
        this.bc = null;
      }
      this.active = false;
      this.status = 'offline';
      this.peers.clear();
      if (!silent) this._setStatus('offline');
    },

    buildLinks(room, pin) {
      const r = cleanRoom(room);
      const p = cleanPin(pin);
      const v = computeVerifier(r, p);
      const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
      const base = isHttp
        ? `${location.origin}${location.pathname}`
        : 'https://bayrsaixan.github.io/safesms-slides/';
      const viewerUrl = `${base}?room=${encodeURIComponent(r)}&v=${encodeURIComponent(v)}`;
      const remoteUrl = `${base}?room=${encodeURIComponent(r)}&pin=${encodeURIComponent(p)}&remote=1`;
      const hostUrl = `${base}?room=${encodeURIComponent(r)}&pin=${encodeURIComponent(p)}&host=1`;
      return { room: r, pin: p, verifier: v, viewerUrl, remoteUrl, hostUrl };
    },

    /* ---------- Shared Team Speaker Notes (Supabase Postgres + Local Cache) ---------- */
    async loadNotes() {
      let cached = {};
      try { cached = JSON.parse(localStorage.getItem('safesms_custom_notes_v1') || '{}') || {}; } catch (_) {}
      try {
        const res = await fetch(
          `${SUPABASE_CFG.url}/rest/v1/safesms_slide_notes?select=slide_id,speaker_name,target_sec,notes_text,updated_by,updated_at`,
          { headers: { apikey: SUPABASE_CFG.publishableKey } }
        );
        if (res.ok) {
          const rows = await res.json();
          const map = Object.assign({}, cached);
          if (Array.isArray(rows)) {
            rows.forEach((row) => {
              if (row && row.slide_id) map[row.slide_id] = row;
            });
          }
          try { localStorage.setItem('safesms_custom_notes_v1', JSON.stringify(map)); } catch (_) {}
          return { ok: true, source: 'supabase', notes: map };
        }
      } catch (_) {}
      return { ok: false, source: 'cache', notes: cached };
    },

    async saveNote({ pin, slideId, speakerName, targetSec, notesText, updatedBy }) {
      const body = {
        p_pin: cleanPin(pin),
        p_slide_id: String(slideId || ''),
        p_speaker_name: String(speakerName || '').trim().slice(0, 60),
        p_target_sec: Math.max(10, Math.min(600, Math.round(Number(targetSec) || 60))),
        p_notes_text: String(notesText || '').slice(0, 4000),
        p_updated_by: String(updatedBy || speakerName || '').trim().slice(0, 60),
      };
      try {
        const res = await fetch(`${SUPABASE_CFG.url}/rest/v1/rpc/save_safesms_slide_note`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_CFG.publishableKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const rawMsg = (data && (data.message || data.hint || data.details)) || '';
          if (rawMsg.includes('INVALID_PIN') || res.status === 401 || res.status === 403) {
            return { ok: false, error: 'Багийн PIN код буруу байна (Анхдагч PIN: 2026).' };
          }
          return { ok: false, error: rawMsg || 'Хадгалах үед алдаа гарлаа.' };
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row && row.slide_id) {
          try {
            const cached = JSON.parse(localStorage.getItem('safesms_custom_notes_v1') || '{}') || {};
            cached[row.slide_id] = row;
            localStorage.setItem('safesms_custom_notes_v1', JSON.stringify(cached));
          } catch (_) {}
          if (this.conn && this.conn.connected && this.connKind === 'supabase') {
            this.conn.broadcast('note', row);
          }
          if (this.bc) {
            try { this.bc.postMessage({ kind: 'note', cid: CLIENT_ID, payload: row }); } catch (_) {}
          }
        }
        return { ok: true, row };
      } catch (err) {
        return { ok: false, error: 'Интернет холболт шалгана уу.' };
      }
    },

    utils: { cleanRoom, cleanPin, computeVerifier, randomRoomCode, sha256Hex },
  };

  window.addEventListener('beforeunload', () => {
    if (SYNC.active) SYNC.disconnect(true);
  });

  window.SafeSMSSync = SYNC;
})();
