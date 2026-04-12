// ============================================================
// Direct Minecraft Server Ping (Java Edition)
// Uses the native Minecraft 1.7+ status protocol over TCP.
// No external API needed — talks straight to the server.
// ============================================================

const net = require('net');

/**
 * Write a VarInt to a buffer.
 */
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

/**
 * Read a VarInt from a buffer starting at offset.
 * Returns { value, bytesRead }.
 */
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

/**
 * Build the Minecraft handshake + status-request packet.
 */
function buildHandshake(host, port) {
  const packetId    = writeVarInt(0x00);
  const protocol    = writeVarInt(767); // protocol version (1.21)
  const hostBuf     = Buffer.from(host, 'utf8');
  const hostLen     = writeVarInt(hostBuf.length);
  const portBuf     = Buffer.alloc(2);
  portBuf.writeUInt16BE(port);
  const nextState   = writeVarInt(1); // 1 = status

  const handshakeData = Buffer.concat([packetId, protocol, hostLen, hostBuf, portBuf, nextState]);
  const handshakeLen  = writeVarInt(handshakeData.length);
  const handshake     = Buffer.concat([handshakeLen, handshakeData]);

  // Status request packet (just packet ID 0x00, no payload)
  const statusReq = Buffer.from([0x01, 0x00]);

  return Buffer.concat([handshake, statusReq]);
}

/**
 * Ping a Minecraft Java server directly.
 * Returns { online, players: { current, max }, version, motd }
 * or throws on failure.
 */
function pingMinecraft(host, port = 25565, timeoutMs = 8000) {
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

    socket.on('timeout', () => fail(new Error('Connection timed out')));
    socket.on('error',   (err) => fail(err));

    socket.connect(port, host, () => {
      socket.write(buildHandshake(host, port));
    });

    socket.on('data', (chunk) => {
      dataBuffer = Buffer.concat([dataBuffer, chunk]);

      try {
        // Parse outer length VarInt
        const lenResult = readVarInt(dataBuffer, 0);
        const totalLen  = lenResult.value + lenResult.bytesRead;

        // Wait until we have the full packet
        if (dataBuffer.length < totalLen) return;

        let offset = lenResult.bytesRead;

        // Parse packet ID (should be 0x00)
        const idResult = readVarInt(dataBuffer, offset);
        offset += idResult.bytesRead;

        // Parse JSON string length
        const strLenResult = readVarInt(dataBuffer, offset);
        offset += strLenResult.bytesRead;

        const jsonStr = dataBuffer.slice(offset, offset + strLenResult.value).toString('utf8');
        const json    = JSON.parse(jsonStr);

        done({
          online:  true,
          players: {
            current: json.players?.online ?? 0,
            max:     json.players?.max    ?? 0,
          },
          version: json.version?.name ?? 'Unknown',
          motd:    typeof json.description === 'string'
            ? json.description
            : json.description?.text ?? '',
        });
      } catch (_) {
        // Not enough data yet — wait for more
      }
    });
  });
}

/**
 * Safe wrapper: never throws, always returns a status object.
 */
async function getMinecraftStatus(host, port = 25565) {
  try {
    return await pingMinecraft(host, port);
  } catch (err) {
    console.error(`Minecraft ping failed (${host}:${port}):`, err.message);
    return { online: false, players: { current: 0, max: 0 } };
  }
}

module.exports = { getMinecraftStatus };
