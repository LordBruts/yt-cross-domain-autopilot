#!/usr/bin/env node
/**
 * Creates the database and the two n8n credentials the v2 pipeline needs, and records
 * their ids in config/deploy.config.json. Secrets live only in environment variables
 * and in the n8n credential store; the config file holds opaque ids.
 *
 *   YT_FORM_PASSWORD=... node v2/scripts/create-credentials.js
 *
 * - The database password is generated here when YT_PG_PASSWORD is not set, handed to
 *   create-database.sh through the environment, and then to n8n. Nobody needs to know it.
 * - YT_FORM_PASSWORD is the review form's login (user "reviewer"). Keep it: you type it
 *   to approve a video.
 *
 * Re-running creates duplicate credentials: the public API cannot list credentials.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { n8nConfig, api, CONFIG, ROOT, readJson } = require('./lib');

async function main() {
  const form = process.env.YT_FORM_PASSWORD;
  if (!form) {
    console.error('Set YT_FORM_PASSWORD (the review form login you will type).');
    process.exit(1);
  }
  const pg = process.env.YT_PG_PASSWORD || crypto.randomBytes(24).toString('base64url');

  execFileSync('sh', [path.join(__dirname, 'create-database.sh')], {
    env: { ...process.env, YT_PG_PASSWORD: pg }, stdio: ['ignore', 'inherit', 'inherit'],
  });

  const cfg = n8nConfig();
  const create = async (name, type, data) => {
    const res = await api(cfg, 'POST', '/api/v1/credentials', { name, type, data });
    console.log('  created ' + type.padEnd(14) + ' id=' + res.id + '  "' + name + '"');
    return { id: res.id, name };
  };

  const out = readJson(CONFIG, {});
  out.credentials = out.credentials || {};
  out.credentials.ytPostgres = await create('YT Autopilot Postgres', 'postgres', {
    host: 'host.docker.internal', port: 5433, database: 'yt_autopilot', user: 'yt_autopilot',
    password: pg, ssl: 'disable', allowUnauthorizedCerts: false, sshTunnel: false,
  });
  out.credentials.reviewForm = await create('YT Review Form Login', 'httpBasicAuth', {
    user: 'reviewer', password: form,
  });

  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(out, null, 2) + '\n');
  console.log('ids written to ' + path.relative(ROOT, CONFIG) + ' (no secrets)');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
