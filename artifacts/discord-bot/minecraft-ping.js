// ============================================================
// Minecraft Server Ping — Java (TCP) + Bedrock (UDP)
// Direct protocol implementation, no external APIs.
// ============================================================

const net  = require('net');
const dgram = require('dgram');

// ── Helpers ───────────────────────────────────────────────────

function writeVarInt(value) {
  const bytes = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (value !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buffer, offset = 0) {
  let value = 0;
  let shift = 0;
  let bytesRead = 0;
  let byte;
  do {
    if (offset + bytesRead >= buffer.length) {
      throw new Error('Buffer too short to read VarInt');
    }
    byte = buffer[offset + bytesRead];
    value |= (byte & 0x7f) << shift;
    shift += 7;
    bytesRead++;
  } while (byte & 0x80);
  return { value, bytesRead };
}

function buildHandshake(host, port) {
  const packetId   = writeVarInt(0x00);
  const protocol   = writeVarInt(767); // 1.21
  const hostBuf    = Buffer.from(host, 'utf8');
  const hostLen    = writeVarInt(hostBuf.length);
  const portBuf    = Buffer.alloc(2);
  portBuf.writeUInt16BE(port);
  const nextState  = writeVarInt(1);

  const handshakeData = Buffer.concat([packetId, protocol, hostLen, hostBuf, portBuf, nextState]);
  const handshakeLen  = writeVarInt(handshakeData.length);
  const handshake     = Buffer.concat([handshakeLen, handshakeData]);

  const statusReq = Buffer.from([0x01, 0x00]);
  return Buffer.concat([handshake, statusReq]);
}

// Strip Minecraft color/format codes (§X) from a string
function stripFormatting(str = '') {
  return str.replace(/§[0-9a-fk-or]/gi, '').trim();
}

// ── Java Edition Ping (TCP) ───────────────────────────────────

/**
 * Ping a Minecraft Java server directly via TCP.
 * Returns { online, players, playerList, version, motd } or throws.
 */
function pingJava(host, port = 25565, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let dataBuffer = Buffer.alloc(0);
    let resolved = false;

    const done = (result) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      resolve(result);
    };

    const fail = (err) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      reject(err);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => fail(new Error('Java ping timed out')));
    socket.on('error',   (err) => fail(err));

    socket.connect(port, host, () => {
      socket.write(buildHandshake(host, port));
    });

    socket.on('data', (chunk) => {
      dataBuffer = Buffer.concat([dataBuffer, chunk]);

      try {
        const lenResult = readVarInt(dataBuffer, 0);
        const totalLen  = lenResult.value + lenResult.bytesRead;
        if (dataBuffer.length < totalLen) return;

        let offset = lenResult.bytesRead;

        const idResult = readVarInt(dataBuffer, offset);
        offset += idResult.bytesRead;

        const strLenResult = readVarInt(dataBuffer, offset);
        offset += strLenResult.bytesRead;

        const jsonStr = dataBuffer.slice(offset, offset + strLenResult.value).toString('utf8');
        const json    = JSON.parse(jsonStr);

        // Player sample list (usernames currently online)
        const sample = Array.isArray(json.players?.sample)
          ? json.players.sample.map((p) => p.name).filter(Boolean)
          : [];

        done({
          online:     true,
          players:    { current: json.players?.online ?? 0, max: json.players?.max ?? 0 },
          playerList: sample,
          version:    json.version?.name ?? 'Unknown',
          motd:       stripFormatting(
            typeof json.description === 'string'
              ? json.description
              : json.description?.text ?? '',
          ),
        });
      } catch (_) {
        // Incomplete data — wait for more
      }
    });
  });
}

// ── Bedrock Edition Ping (UDP / RakNet) ───────────────────────

// RakNet magic bytes (appear in every offline ping/pong)
const RAKNET_MAGIC = Buffer.from(
  '00ffff00fefefefefdfdfdfd12345678',
  'hex',
);

/**
 * Ping a Minecraft Bedrock server via UDP (RakNet Unconnected Ping).
 * Returns { online, players, version, edition } or throws.
 */
function pingBedrock(host, port = 19132, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let resolved = false;

    const done = (result) => {
      if (resolved) return;
      resolved = true;
      try { socket.close(); } catch (_) {}
      resolve(result);
    };

    const fail = (err) => {
      if (resolved) return;
      resolved = true;
      try { socket.close(); } catch (_) {}
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('Bedrock ping timed out')), timeoutMs);

    // Build Unconnected Ping packet (0x01)
    const ping = Buffer.alloc(1 + 8 + 16 + 8);
    let offset = 0;
    ping.writeUInt8(0x01, offset++);                   // packet ID
    // Time (8 bytes, BigInt LE — RakNet uses little-endian for client time)
    const now = BigInt(Date.now());
    ping.writeBigInt64LE(now, offset); offset += 8;
    RAKNET_MAGIC.copy(ping, offset);   offset += 16;
    // Client GUID (random 8 bytes)
    const guid = BigInt('0x' + Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0'));
    ping.writeBigInt64LE(guid, offset);

    socket.on('error', (err) => { clearTimeout(timer); fail(err); });

    socket.on('message', (msg) => {
      clearTimeout(timer);
      try {
        // Unconnected Pong: 0x1c | 8b time | 8b guid | 16b magic | 2b strLen | str
        if (msg[0] !== 0x1c) { fail(new Error('Unexpected packet ID')); return; }

        const strLen = msg.readUInt16BE(1 + 8 + 8 + 16);
        const motd   = msg.slice(1 + 8 + 8 + 16 + 2, 1 + 8 + 8 + 16 + 2 + strLen).toString('utf8');

        // MOTD format: MCPE;Name;Protocol;Version;Online;Max;GUID;World;Mode;...
        const parts   = motd.split(';');
        const edition = parts[0] ?? 'MCBE';  // MCPE = Bedrock
        const version = parts[3] ?? 'Unknown';
        const current = parseInt(parts[4], 10) || 0;
        const max     = parseInt(parts[5], 10) || 0;

        done({
          online:  true,
          players: { current, max },
          version,
          edition: edition === 'MCPE' ? 'Bedrock' : edition,
        });
      } catch (err) {
        fail(err);
      }
    });

    socket.send(ping, 0, ping.length, port, host, (err) => {
      if (err) { clearTimeout(timer); fail(err); }
    });
  });
}

// ── Safe exports ──────────────────────────────────────────────

/**
 * Get Java server status. Never throws.
 * Returns { online, players, playerList, version, motd }
 */
async function getJavaStatus(host, port = 25565) {
  try {
    return await pingJava(host, port);
  } catch (err) {
    console.error(`Java ping failed (${host}:${port}): ${err.message}`);
    return { online: false, players: { current: 0, max: 0 }, playerList: [], version: null };
  }
}

/**
 * Get Bedrock server status. Never throws.
 * Returns { online, players, version, edition }
 */
async function getBedrockStatus(host, port = 19132) {
  try {
    return await pingBedrock(host, port);
  } catch (err) {
    // Bedrock is optional — silence the log unless debugging
    return { online: false, players: { current: 0, max: 0 }, version: null };
  }
}

module.exports = { getJavaStatus, getBedrockStatus };
