# Retro Flight Wall & ATC Radar

A 1970s/80s-inspired dual-view flight tracker display:
- **Flight Wall**: Solari split-flap + 5×7 LED dot-matrix board with airline logos, routes, and live telemetry.
- **Green Radar**: P-7 phosphor CRT air traffic control scope with sweeping beam, trails, and clickable targets.

## Quick Start (Live Flights)

Requires **Node.js 18+** (uses built-in `http` and `fetch`, zero `npm install` needed).

1. Start the local server:
   ```bash
   node server.js
   ```
2. Open `http://localhost:3000` in your browser.
3. Click **`⚙` (Settings)**:
   - Set **DATA SOURCE** to **`Live ADS-B (/api/flights)`**
   - Enter your **Home Latitude / Longitude** (or click **USE MY LOCATION**)
   - Customize the **WALL / STATION NAME** (e.g. `"ALEX'S FLIGHT WALL"`)
   - Click **APPLY**

## Raspberry Pi Kiosk Setup (Physical Gift Display)

To auto-launch fullscreen on a Raspberry Pi connected to a monitor or framed screen:
1. Run `node /path/to/flight-wall/server.js` on boot (e.g., via `systemd` or `pm2`).
2. Launch Chromium in kiosk mode:
   ```bash
   chromium-browser --kiosk --app=http://localhost:3000
   ```
