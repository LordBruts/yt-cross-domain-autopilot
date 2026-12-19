#!/usr/bin/env node
/**
 * Deploys the generated v2 workflows to the LOCAL n8n (http://localhost:5678), INACTIVE.
 * Adapted from GymRamp's scripts/deploy.js.
 *
 *   node v2/scripts/deploy.js                 # create or update all eight, attach credentials
 *   node v2/scripts/deploy.js --allow-missing # deploy even when the v2-only credentials are not created yet
 *   node v2/scripts/deploy.js --verify        # read back and check, change nothing
 *
 * - Sub-workflows go first; their ids replace the __WF_*__ placeholders (n8n accepts a
 *   literal placeholder id and fails only at runtime).
 * - Credentials are attached by node type from config/autopilot.config.json
 *   (existing_credentials) and config/deploy.config.json (created by create-credentials.js).
 *   The check derives what a node NEEDS from its own parameters, not from a name map
 *   (repo CLAUDE.md: a name map goes stale and a verifier reading it is blind).
 * - An update is a full PUT, which drops any credential missing from the payload (repo
 *   CLAUDE.md); every node is sent with its credentials, so nothing is lost.
 * - Never activates anything.
 */

const fs = require('fs');
const path = require('path');
const { n8nConfig, api, CONFIG, DEPLOYED, ROOT, readJson } = require('./lib');

const ORDER = ['errors', 'topic', 'research', 'analysis', 'script', 'video', 'upload', 'main'];
const PLACEHOLDER = { __WF_ERRORS__: 'errors', __WF_TOPIC__: 'topic', __WF_RESEARCH__: 'research', __WF_ANALYSIS__: 'analysis',
  __WF_SCRIPT__: 'script', __WF_VIDEO__: 'video', __WF_UPLOAD__: 'upload' };
const MISSING = Symbol('missing');

function credentialSet() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'autopilot.config.json'), 'utf8')).existing_credentials;
  const made = (readJson(CONFIG, {}).credentials) || {};
  return { ...app, ytPostgres: made.ytPostgres, reviewForm: made.reviewForm };
}

// What a node needs, from its own parameters.
function credentialsFor(node, c) {
  const p = node.parameters || {};
  const need = (type, ref) => (ref && ref.id ? { [type]: ref } : MISSING);
  switch (node.type) {
    case 'n8n-nodes-base.postgres':
      return node.name === 'Postgres · Content Memory' ? need('postgres', c.contentEnginePostgres) : need('postgres', c.ytPostgres);
    case '@n8n/n8n-nodes-langchain.lmChatOpenRouter': return need('openRouterApi', c.openRouterApi);
    case 'n8n-nodes-base.gmail': return need('gmailOAuth2', c.gmailOAuth2);
    case 'n8n-nodes-base.youTube': return need('youTubeOAuth2Api', c.youTubeOAuth2Api);
    case 'n8n-nodes-base.wait': return p.incomingAuthentication === 'basicAuth' ? need('httpBasicAuth', c.reviewForm) : null;
    case 'n8n-nodes-base.httpRequest':
      if (p.authentication === 'predefinedCredentialType' && p.nodeCredentialType === 'youTubeOAuth2Api') return need('youTubeOAuth2Api', c.youTubeOAuth2Api);
      if (p.authentication && p.authentication !== 'none') return MISSING; // an auth mode this map does not know
      return null;
    default: return null;
  }
}

function prepare(key, ids, creds, allowMissing) {
  let text = fs.readFileSync(path.join(ROOT, key + '.workflow.json'), 'utf8');
  for (const [ph, dep] of Object.entries(PLACEHOLDER)) {
    if (!text.includes(ph)) continue;
    if (!ids[dep]) throw new Error(key + ' needs ' + dep + ' deployed first (' + ph + ')');
    text = text.split(ph).join(ids[dep]);
  }
  const left = text.match(/__WF_[A-Z]+__/g);
  if (left) throw new Error(key + ': unsubstituted placeholders ' + [...new Set(left)].join(', '));
  const wf = JSON.parse(text);
  const missing = [];
  for (const node of wf.nodes) {
    const want = credentialsFor(node, creds);
    if (want === MISSING) { missing.push(node.name); continue; }
    if (want) node.credentials = Object.fromEntries(Object.entries(want).map(([t, r]) => [t, { id: r.id, name: r.name }]));
  }
  if (missing.length && !allowMissing) throw new Error(key + ': no credential for ' + missing.join(', ') + ' — run create-credentials.js, or pass --allow-missing');
  return { wf, missing };
}

function audit(live, generated, creds) {
  const problems = [];
  for (const n of live.nodes) {
    if (credentialsFor(n, creds) && !(n.credentials && Object.keys(n.credentials).length)) problems.push('no credential on "' + n.name + '"');
  }
  if (JSON.stringify(live.connections) !== JSON.stringify(generated.connections)) problems.push('connections differ from the generated workflow');
  if (live.active) problems.push('workflow is ACTIVE (deploy never activates)');
  return problems;
}

async function main() {
  const verifyOnly = process.argv.includes('--verify');
  const allowMissing = process.argv.includes('--allow-missing');
  const cfg = n8nConfig();
  const creds = credentialSet();
  const ids = readJson(DEPLOYED, {});
  let bad = 0;
  for (const key of ORDER) {
    const { wf, missing } = prepare(key, ids, creds, allowMissing || verifyOnly);
    const payload = { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: wf.settings };
    let live;
    if (verifyOnly) {
      if (!ids[key]) { console.log(key.padEnd(9) + ' not deployed'); bad++; continue; }
      live = await api(cfg, 'GET', '/api/v1/workflows/' + ids[key]);
    } else if (ids[key]) {
      live = await api(cfg, 'PUT', '/api/v1/workflows/' + ids[key], payload);
    } else {
      live = await api(cfg, 'POST', '/api/v1/workflows', payload);
      ids[key] = live.id;
      fs.writeFileSync(DEPLOYED, JSON.stringify(ids, null, 2) + '\n');
    }
    live = await api(cfg, 'GET', '/api/v1/workflows/' + ids[key]);
    const problems = audit(live, wf, creds);
    const pending = missing.length ? '  (credential pending: ' + missing.join(', ') + ')' : '';
    console.log(key.padEnd(9) + ' ' + ids[key] + '  ' + String(live.nodes.length).padStart(2) + ' nodes  active=' + live.active + pending);
    for (const p of problems) {
      if (allowMissing && p.startsWith('no credential') && missing.some((m) => p.includes('"' + m + '"'))) continue;
      console.log('          PROBLEM ' + p);
      bad++;
    }
  }
  if (!verifyOnly) fs.writeFileSync(DEPLOYED, JSON.stringify(ids, null, 2) + '\n');
  console.log(bad ? bad + ' problem(s)' : 'deployed and verified, all inactive');
  process.exitCode = bad ? 1 : 0;
}

main().catch((e) => { console.error(e.message); process.exit(1); });
