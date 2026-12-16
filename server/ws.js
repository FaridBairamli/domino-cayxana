'use strict';

/**
 * Minimal zero-dependency RFC 6455 WebSocket server.
 * Supports text frames, fragmentation, ping/pong keepalive, and clean close.
 */

const crypto = require('crypto');
const EventEmitter = require('events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function buildFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

class WSClient extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.readyState = 1; // OPEN
    this.isAlive = true;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragOpcode = null;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  send(data) {
    if (this.readyState !== 1) return;
    const str = typeof data === 'string' ? data : JSON.stringify(data);
    try {
      this.socket.write(buildFrame(0x1, Buffer.from(str, 'utf8')));
    } catch {
      this._handleClose();
    }
  }

  ping() {
    if (this.readyState !== 1) return;
    try {
      this.socket.write(buildFrame(0x9, Buffer.alloc(0)));
    } catch {
      this._handleClose();
    }
  }

  close(code = 1000) {
    if (this.readyState !== 1) return;
    this.readyState = 2;
    const buf = Buffer.alloc(2);
    buf.writeUInt16BE(code, 0);
    try {
      this.socket.write(buildFrame(0x8, buf));
      this.socket.end();
    } catch {
      // ignore
    }
    this._handleClose();
  }

  _handleClose() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }

  _onData(chunk) {
    this._buffer = Buffer.concat([this._buffer, chunk]);

    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        payloadLen = Number(this._buffer.readBigUInt64BE(2));
        offset = 10;
      }

      if (payloadLen > 2 * 1024 * 1024) {
        this.close(1009);
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (this._buffer.length < offset + maskLen + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = this._buffer.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.from(this._buffer.subarray(offset, offset + payloadLen));
      this._buffer = this._buffer.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        this.close(1000);
        return;
      } else if (opcode === 0x9) {
        // Ping -> reply Pong
        if (this.readyState === 1) {
          try {
            this.socket.write(buildFrame(0xa, payload));
          } catch {}
        }
      } else if (opcode === 0xa) {
        this.isAlive = true;
      } else if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        if (opcode !== 0x0) {
          this._fragments = [payload];
          this._fragOpcode = opcode;
        } else {
          this._fragments.push(payload);
        }
        if (fin) {
          const full = Buffer.concat(this._fragments);
          this._fragments = [];
          if (this._fragOpcode === 0x1) {
            this.emit('message', full.toString('utf8'));
          }
        }
      }
    }
  }
}

class SimpleWSServer extends EventEmitter {
  constructor(httpServer) {
    super();
    this.clients = new Set();

    httpServer.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept = crypto
        .createHash('sha1')
        .update(key + WS_GUID)
        .digest('base64');

      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );

      const client = new WSClient(socket, req);
      this.clients.add(client);
      client.on('close', () => this.clients.delete(client));
      this.emit('connection', client, req);
    });

    this._pingInterval = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          client.close(1001);
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, 30000);
    if (this._pingInterval.unref) this._pingInterval.unref();
  }

  close() {
    clearInterval(this._pingInterval);
    for (const c of this.clients) c.close(1001);
  }
}

module.exports = { SimpleWSServer };
