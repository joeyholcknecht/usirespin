# USI Memorial Madness Bracket — Winter Stream Overlay & Control Website

A real-time, winter/Christmas-themed tournament control website and OBS stream overlay built for the **USI Memorial Madness Bracket** ranking and live **$5 Seed Re-Spin** preshow.

## Features
- **Host & Co-Host Control Dashboard (`/`)**:
  - Add, edit, color-code, lock, and delete teams.
  - Customize rankings via drag-and-drop or up/down controls.
  - **Live $5 Seed Re-Spin (1-for-1 Swap)**: Randomizes a team's seed, increments the respinned money pot, and triggers a live **Winter Seed Wheel Animation** on `/overlay`.
  - **Customize Seed / Purchase Placement**: Pick any team and choose the exact seed & Round 1 matchup slot they move to (Swap or Shift mode), with optional purchase price and buyer tag.
  - **Chip-In & Prize Pool Controls**: Set a custom starting prize pool, configure the respin-to-pool percentage split (default 50/50 with org), record contributions (`+$5`, `+$10`, `+$20`, `+$50`, or custom amounts) with live popup toast alerts on the stream overlay, and configure Venmo/CashApp/PayPal/Zelle payment handles.
  - **Custom Bracket Size (2–64 Teams)**: Type any exact team count with minimal Round 1 byes and no empty `vs BYE` clutter.
  - **Live Countdown Timer**: Synced preshow countdown timer controllable from the dashboard.
  - **Optional Co-Host PIN**: Lock write controls behind a PIN while keeping `/overlay` and `/view` public.
- **OBS Stream Overlay (`/overlay`)**:
  - Transparent-ready 1080p broadcast layout (or `/overlay?bg=winter` for a full midnight-winter backdrop).
  - Real-time WebSocket updates whenever the dashboard changes.
  - Live animated seed wheel reveal modal, falling snow with uneven drift accumulation, holiday lights, live seedings, Round 1 preshow matchups + Re-Spin Here centerpiece, and bottom activity ticker.
- **Public Spectator Page (`/view`)**:
  - Read-only winter website for players and viewers to watch live rankings, matchups, countdown, and pot totals.

## Quick Start

```bash
npm install
npm start
```

Then open:
- **Host Dashboard**: `http://localhost:3000`
- **OBS Browser Source**: `http://localhost:3000/overlay` (recommended `1920 x 1080`)
- **Overlay Preview with Background**: `http://localhost:3000/overlay?bg=winter`
- **Public Spectator View**: `http://localhost:3000/view`

## Hosting for Co-Hosts
Deploy this Node.js app to any host supporting WebSockets and persistent disk (e.g. Railway, Render, Fly.io, or a VPS). State is saved automatically to `data/state.json`. Set `PORT` in your host environment if needed and configure an optional **Co-Host PIN** in **Settings** before sharing the dashboard link.
