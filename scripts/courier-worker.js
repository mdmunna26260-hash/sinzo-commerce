#!/usr/bin/env node
/* Scheduled Steadfast → order status sync.
   npm run courier:sync    one pass (cron-friendly)
   npm run courier:worker  poll every 10 minutes
   Auth is the runtime CRON_SECRET; nothing here reads courier keys, stock or customer data.
   The endpoint is internal-only (127.0.0.1 by default); COURIER_SYNC_API_URL overrides it for
   a compose network or a remote host. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
for (const filename of ['.env', '.env.local']) {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '..', filename), 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  } catch {}
}
const secret = process.env.CRON_SECRET || '';
if (secret.length < 32 || /change.?me|your.?secret|placeholder/i.test(secret)) {
  console.error('Set a strong runtime CRON_SECRET (openssl rand -hex 32) before starting the courier sync.');
  process.exit(1);
}
const endpoint = process.env.COURIER_SYNC_API_URL || 'http://127.0.0.1:3000/api/cron/courier-sync';
let url;
try { url = new URL(endpoint); } catch { console.error('Invalid COURIER_SYNC_API_URL'); process.exit(1); }
if (!['http:', 'https:'].includes(url.protocol)) { console.error('Invalid COURIER_SYNC_API_URL protocol'); process.exit(1); }

const once = process.argv.includes('--once');
const interval = Math.max(Number(process.env.COURIER_SYNC_MINUTES) || 10, 1) * 60_000;
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

async function run() {
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(120_000),
      redirect: 'error',
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('Courier sync rejected (HTTP ' + response.status + '). ' + (result.error || 'Check the app log.'));
      return false;
    }
    if (result.configured === false) {
      console.error('Courier sync skipped: Steadfast API key/secret missing in Settings → Courier.');
      return false;
    }
    console.log(`Courier sync: checked=${result.checked}, changed=${result.changed}, delivered=${result.delivered}, returned=${result.returned}, failed=${result.failed}`);
    return !result.failed;
  } catch {
    console.error('Courier sync unavailable (network or timeout). The next pass retries; nothing is written twice.');
    return false;
  }
}

(async () => {
  do {
    const ok = await run();
    if (once) { process.exitCode = ok ? 0 : 1; break; }
    // Sleep in short slices so Ctrl-C / SIGTERM stops cleanly instead of mid-run.
    const until = Date.now() + interval;
    while (!stopping && Date.now() < until) await new Promise((r) => setTimeout(r, 5000));
  } while (!stopping);
})().catch(() => { process.exitCode = 1; });
