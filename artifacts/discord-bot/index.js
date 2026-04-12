// ============================================================
// Minecraft Server Status Discord Bot
// Uses discord.js v14 + direct TCP ping + Express keep-alive
// ============================================================

const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const express = require('express');
const { getMinecraftStatus } = require('./minecraft-ping');

// ── Configuration ────────────────────────────────────────────
// All sensitive values come from environment variables (Replit Secrets).
//   DISCORD_BOT_TOKEN   — your bot token from discord.com/developers/applications
//   DISCORD_CHANNEL_ID  — right-click a channel → Copy Channel ID
//   MINECRAFT_SERVER_IP — e.g. play.example.com or play.example.com:25565
const BOT_TOKEN        = process.env.DISCORD_BOT_TOKEN;
const CHANNEL_ID       = process.env.DISCORD_CHANNEL_ID;
const MINECRAFT_SERVER = process.env.MINECRAFT_SERVER_IP;

// Parse host and port from "host:port" or just "host"
const [MC_HOST, MC_PORT_STR] = MINECRAFT_SERVER.split(':');
const MC_PORT = MC_PORT_STR ? parseInt(MC_PORT_STR, 10) : 25565;

// How often (ms) to refresh the embed — 30 seconds
const UPDATE_INTERVAL_MS = 30_000;

// ── Express keep-alive server ────────────────────────────────
// A tiny HTTP server so UptimeRobot can ping this URL and keep
// the Replit project alive 24/7.
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (_req, res) => {
  res.send('Bot is alive!');
});

app.listen(PORT, () => {
  console.log(`Keep-alive server listening on port ${PORT}`);
});

// ── Discord client ────────────────────────────────────────────
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

// We store the single status message here so we can edit it instead
// of sending a new one every update.
let statusMessage = null;

// ── Build the status embed ────────────────────────────────────
function buildEmbed(status) {
  const isOnline = status.online;

  return new EmbedBuilder()
    .setTitle('Minecraft Server Status')
    .setColor(isOnline ? 0x57f287 : 0xed4245) // green : red
    .addFields(
      {
        name:   'Status',
        value:  isOnline ? '🟢 Online' : '🔴 Offline',
        inline: true,
      },
      {
        name:   'Players',
        value:  isOnline
          ? `${status.players.current} / ${status.players.max}`
          : 'N/A',
        inline: true,
      },
      {
        name:   'Server',
        value:  MINECRAFT_SERVER,
        inline: false,
      },
    )
    .setFooter({ text: 'Auto-updating system' })
    .setTimestamp();
}

// ── Update (or create) the status message ────────────────────
async function updateStatus() {
  // Direct TCP ping to the Minecraft server — no external API
  const status = await getMinecraftStatus(MC_HOST, MC_PORT);
  const embed  = buildEmbed(status);

  console.log(`[${new Date().toISOString()}] Ping result — ${status.online ? 'Online' : 'Offline'} | players: ${status.players.current}/${status.players.max}`);

  try {
    if (statusMessage) {
      // Edit the existing message — no spam, same message forever.
      await statusMessage.edit({ embeds: [embed] });
    } else {
      // First run: find or send the message.
      const channel = await client.channels.fetch(CHANNEL_ID);
      if (!channel) {
        console.error('Channel not found! Check DISCORD_CHANNEL_ID.');
        return;
      }

      // Try to find an existing bot message to reuse.
      const fetched  = await channel.messages.fetch({ limit: 20 });
      const existing = fetched.find(
        (m) => m.author.id === client.user.id && m.embeds.length > 0,
      );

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
    // If message was deleted or something went wrong, reset so we create a new one.
    console.error('Error updating embed:', err.message);
    statusMessage = null;
  }
}

// ── Bot ready ────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`Bot is ready — logged in as ${client.user.tag}`);
  console.log(`Pinging Minecraft server: ${MC_HOST}:${MC_PORT}`);

  // Run immediately on startup, then every UPDATE_INTERVAL_MS.
  await updateStatus();
  setInterval(updateStatus, UPDATE_INTERVAL_MS);
});

// ── Login ─────────────────────────────────────────────────────
client.login(BOT_TOKEN).catch((err) => {
  console.error('Failed to log in to Discord:', err.message);
  process.exit(1);
});
