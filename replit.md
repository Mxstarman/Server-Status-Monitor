# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.

## Discord Bot (`artifacts/discord-bot`)

A Discord bot that shows live Minecraft server status in an auto-updating embed.

- **Entry point**: `artifacts/discord-bot/index.js`
- **Dependencies**: discord.js v14, axios, express
- **Workflow**: `Discord Bot` — runs `node artifacts/discord-bot/index.js`
- **Keep-alive**: Express server on port 3000 (ping with UptimeRobot)
- **Update interval**: Every 30 seconds via `message.edit()`
- **Minecraft API**: mcstatus.io (no API key needed)

### Required Secrets
- `DISCORD_BOT_TOKEN` — Bot token from discord.com/developers/applications
- `DISCORD_CHANNEL_ID` — Channel ID where the embed is posted
- `MINECRAFT_SERVER_IP` — Server address (e.g. play.example.com)

### Bot Permissions Required
The bot needs these channel permissions: View Channel, Send Messages, Embed Links, Read Message History
