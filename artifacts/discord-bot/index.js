// ============================================================
// Minecraft Server Status Discord Bot
// Uses discord.js v14 + mcstatus.io API + Express keep-alive
// ============================================================

const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const axios = require('axios');
const express = require('express');

// ── Configuration ────────────────────────────────────────────
// All sensitive values come from environment variables (Replit Secrets).
// Set these in the Replit Secrets tab:
//   DISCORD_BOT_TOKEN   — your bot token from discord.com/developers/applications
//   DISCORD_CHANNEL_ID  — right-click a channel → Copy Channel ID
//   MINECRAFT_SERVER_IP — e.g. play.example.com or play.example.com:25565
const BOT_TOKEN        = process.env.DISCORD_BOT_TOKEN;
const CHANNEL_ID       = process.env.DISCORD_CHANNEL_ID;
const MINECRAFT_SERVER = process.env.MINECRAFT_SERVER_IP;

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

// ── Fetch Minecraft server status ────────────────────────────
// Uses the free mcstatus.io API — no API key needed.
async function fetchMinecraftStatus() {
  try {
    const url = `https://api.mcstatus.io/v2/status/java/${encodeURIComponent(MINECRAFT_SERVER)}`;
    const { data } = await axios.get(url, { timeout: 10_000 });

    return {
      online: data.online === true,
      players: {
        current: data.players?.online ?? 0,
        max:     data.players?.max    ?? 0,
      },
    };
  } catch (err) {
    // Network error or API failure — report server as offline, don't crash.
    console.error('Failed to fetch Minecraft status:', err.message);
    return { online: false, players: { current: 0, max: 0 } };
  }
}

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
  const status = await fetchMinecraftStatus();
  const embed  = buildEmbed(status);

  try {
    if (statusMessage) {
      // Edit the existing message — no spam, same message forever.
      await statusMessage.edit({ embeds: [embed] });
      console.log(`[${new Date().toISOString()}] Embed updated — ${status.online ? 'Online' : 'Offline'} | ${status.players.current}/${status.players.max}`);
    } else {
      // First run: find or send the message.
      const channel = await client.channels.fetch(CHANNEL_ID);
      if (!channel) {
        console.error('Channel not found! Check DISCORD_CHANNEL_ID.');
        return;
      }

      // Try to find an existing bot message to reuse.
      const fetched = await channel.messages.fetch({ limit: 20 });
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

  // Run immediately on startup, then every UPDATE_INTERVAL_MS.
  await updateStatus();
  setInterval(updateStatus, UPDATE_INTERVAL_MS);
});

// ── Login ─────────────────────────────────────────────────────
client.login(BOT_TOKEN).catch((err) => {
  console.error('Failed to log in to Discord:', err.message);
  process.exit(1);
});
