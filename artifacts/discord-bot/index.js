// ============================================================
// Minecraft Server Status Discord Bot
// discord.js v14 + direct TCP/UDP ping + Express keep-alive
// ============================================================

const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const express = require('express');
const { getJavaStatus, getBedrockStatus } = require('./minecraft-ping');

// ── Configuration ─────────────────────────────────────────────
const BOT_TOKEN        = process.env.DISCORD_BOT_TOKEN;
const CHANNEL_ID       = process.env.DISCORD_CHANNEL_ID;
const MINECRAFT_SERVER = process.env.MINECRAFT_SERVER_IP;

// Parse "host:port" or plain "host"
const [MC_HOST, MC_PORT_STR] = MINECRAFT_SERVER.split(':');
const MC_PORT    = MC_PORT_STR ? parseInt(MC_PORT_STR, 10) : 25565;
// Geyser on Aternos shares the same port as Java (both TCP + UDP on one port)
const MC_PORT_BE = MC_PORT;

// Refresh interval: 30 seconds
const UPDATE_INTERVAL_MS = 30_000;

// ── Express keep-alive ────────────────────────────────────────
const app  = express();
const PORT = process.env.PORT || 3000;

app.get('/', (_req, res) => res.send('Bot is alive!'));
app.listen(PORT, () => console.log(`Keep-alive server on port ${PORT}`));

// ── Discord client ────────────────────────────────────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

let statusMessage   = null;  // the one embed message we reuse forever
let wasOnline       = null;  // tracks previous online state for restart detection
let serverUpSince   = null;  // Date when server last came (back) online

// ── Uptime helper ─────────────────────────────────────────────
// Returns a human-readable duration string like "2h 15m 30s"
function formatUptime(since) {
  if (!since) return null;
  const totalSec = Math.floor((Date.now() - since.getTime()) / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(' ');
}

// ── Build embed ───────────────────────────────────────────────
function buildEmbed(java, bedrock) {
  const isOnline  = java.online;
  const isBedrock = bedrock.online;

  // Determine server type label
  let serverType;
  if (isOnline && isBedrock)       serverType = '☕ Java  +  📱 Bedrock';
  else if (isOnline)               serverType = '☕ Java Edition';
  else if (isBedrock)              serverType = '📱 Bedrock Edition';
  else                             serverType = 'Unknown';

  // Active source for player data
  const src = isOnline ? java : (isBedrock ? bedrock : java);

  // Player list (Java only — Bedrock doesn't expose names via ping)
  const playerNames = java.playerList ?? [];
  let playersValue;
  if (!isOnline) {
    playersValue = '*Offline*';
  } else if (playerNames.length > 0) {
    // Show up to 20 names to stay within Discord's field limit
    const shown = playerNames.slice(0, 20).map((n) => `\`${n}\``).join(', ');
    const extra = playerNames.length > 20 ? ` +${playerNames.length - 20} more` : '';
    playersValue = `${shown}${extra}`;
  } else {
    playersValue = '*No players online*';
  }

  // Uptime field — shows both a live duration counter and the exact timestamp
  let upSinceValue = '*N/A*';
  if (serverUpSince) {
    const unixSec  = Math.floor(serverUpSince.getTime() / 1000);
    const duration = formatUptime(serverUpSince);
    // e.g. "⏱ 2h 15m 30s  (since Apr 12, 2026 20:59)"
    upSinceValue = `⏱ **${duration}**\nSince <t:${unixSec}:f>`;
  }

  const embed = new EmbedBuilder()
    .setTitle('🌐  Minecraft Server Status')
    .setColor(isOnline || isBedrock ? 0x57f287 : 0xed4245)
    .addFields(
      {
        name:   'Status',
        value:  isOnline || isBedrock ? '🟢 Online' : '🔴 Offline',
        inline: true,
      },
      {
        name:   'Players',
        value:  (isOnline || isBedrock)
          ? `**${src.players.current}** / ${src.players.max}`
          : '*N/A*',
        inline: true,
      },
      {
        name:   'Server Type',
        value:  (isOnline || isBedrock) ? serverType : '*N/A*',
        inline: true,
      },
      {
        name:   'Version',
        value:  (isOnline && java.version) ? `\`${java.version}\``
              : (isBedrock && bedrock.version) ? `\`${bedrock.version}\``
              : '*N/A*',
        inline: true,
      },
      {
        name:   'Uptime',
        value:  upSinceValue,
        inline: true,
      },
      {
        name:   'Server Address',
        value:  `\`${MINECRAFT_SERVER}\``,
        inline: true,
      },
    )
    .setFooter({ text: 'Auto-updating every 30s' })
    .setTimestamp();

  // Only add player list field when there's something meaningful to show
  if (isOnline) {
    embed.addFields({
      name:  `Online Players (${java.players.current})`,
      value: playersValue,
    });
  }

  return embed;
}

// ── Update (or create) the status message ────────────────────
async function updateStatus() {
  // Ping Java and Bedrock simultaneously
  const [java, bedrock] = await Promise.all([
    getJavaStatus(MC_HOST, MC_PORT),
    getBedrockStatus(MC_HOST, MC_PORT_BE),
  ]);

  const nowOnline = java.online || bedrock.online;

  // Track server up-since: set when coming online after being offline (or on first run)
  if (nowOnline && !wasOnline) {
    serverUpSince = new Date();
    console.log(`Server came online at ${serverUpSince.toISOString()}`);
  } else if (!nowOnline) {
    // Server went offline — clear up-since so it refreshes on next restart
    serverUpSince = null;
  }
  wasOnline = nowOnline;

  const embed = buildEmbed(java, bedrock);

  console.log(
    `[${new Date().toISOString()}] Java: ${java.online ? `Online ${java.players.current}/${java.players.max} — v${java.version}` : 'Offline'} | ` +
    `Bedrock: ${bedrock.online ? `Online ${bedrock.players.current}/${bedrock.players.max}` : 'Offline'} | ` +
    `Players: [${(java.playerList ?? []).join(', ') || 'none'}]`,
  );

  try {
    if (statusMessage) {
      await statusMessage.edit({ embeds: [embed] });
    } else {
      const channel = await client.channels.fetch(CHANNEL_ID);
      if (!channel) { console.error('Channel not found — check DISCORD_CHANNEL_ID'); return; }

      // Reuse an existing bot embed if found
      const fetched  = await channel.messages.fetch({ limit: 20 });
      const existing = fetched.find((m) => m.author.id === client.user.id && m.embeds.length > 0);

      if (existing) {
        statusMessage = existing;
        await statusMessage.edit({ embeds: [embed] });
        console.log('Reusing existing status message.');
      } else {
        statusMessage = await channel.send({ embeds: [embed] });
        console.log('Sent new status message.');
      }
    }
  } catch (err) {
    console.error('Error updating embed:', err.message);
    statusMessage = null; // reset so we create a fresh one next cycle
  }
}

// ── Bot ready ─────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`Bot is ready — logged in as ${client.user.tag}`);
  console.log(`Java target : ${MC_HOST}:${MC_PORT}`);
  console.log(`Bedrock target: ${MC_HOST}:${MC_PORT_BE}`);

  await updateStatus();
  setInterval(updateStatus, UPDATE_INTERVAL_MS);
});

// ── Login ──────────────────────────────────────────────────────
client.login(BOT_TOKEN).catch((err) => {
  console.error('Failed to log in:', err.message);
  process.exit(1);
});
