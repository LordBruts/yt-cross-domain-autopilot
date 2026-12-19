#!/usr/bin/env node
/**
 * Structural checks validate_workflow does not make, run on every generated export
 * (adapted from GymRamp's scripts/test-wiring.js):
 *
 *   - every node with onError=continueErrorOutput has its error output (main[1]) wired;
 *   - every Switch with fallbackOutput 'extra' has rules + 1 outputs, all wired;
 *   - every IF has its true output wired;
 *   - no orphan nodes (AI sub-nodes count as wired through their ai_* links);
 *   - YT · Autopilot: the upload cannot be reached without the approval wait and the
 *     Approved branch; an expired review (Decision fallback) reaches its email;
 *   - YT · Produce Video: a lost job (404) and the poll limit both reach a failed return.
 *
 *   node v2/scripts/test-wiring.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failures = 0;
const fail = (wf, msg) => { failures++; console.log('  FAIL ' + wf + ': ' + msg); };

function reachable(wf, from, blocked = new Set()) {
  const seen = new Set();
  const stack = [...from];
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name) || blocked.has(name)) continue;
    seen.add(name);
    for (const port of (wf.connections[name] || {}).main || []) for (const t of port) stack.push(t.node);
  }
  return seen;
}

const files = fs.readdirSync(ROOT).filter((f) => f.endsWith('.workflow.json'));
if (!files.length) { console.log('no *.workflow.json — run build-workflows.js first'); process.exit(1); }

for (const file of files) {
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const out = (name) => wf.connections[name] || {};
  const wired = new Set();
  for (const [from, byType] of Object.entries(wf.connections)) {
    for (const ports of Object.values(byType)) for (const port of ports) for (const t of port) { wired.add(from); wired.add(t.node); }
  }

  for (const n of wf.nodes) {
    const main = out(n.name).main || [];
    if (!wired.has(n.name) && wf.nodes.length > 1) fail(wf.name, 'orphan node "' + n.name + '"');
    if (n.onError === 'continueErrorOutput' && !(main[1] && main[1].length)) {
      fail(wf.name, '"' + n.name + '" has continueErrorOutput but main[1] is not wired');
    }
    if (n.type === 'n8n-nodes-base.switch') {
      const rules = n.parameters.rules.values.length;
      const expected = rules + (n.parameters.options.fallbackOutput === 'extra' ? 1 : 0);
      for (let i = 0; i < expected; i++) if (!(main[i] && main[i].length)) fail(wf.name, 'Switch "' + n.name + '" output ' + i + ' of ' + expected + ' not wired');
    }
    if (n.type === 'n8n-nodes-base.if' && !(main[0] && main[0].length)) fail(wf.name, 'IF "' + n.name + '" true output not wired');
    if (n.type === 'n8n-nodes-base.gmail' && !n.onError) fail(wf.name, 'Gmail "' + n.name + '" has no onError (a failed email must not fail the run silently or loudly by accident)');
  }

  const has = (name) => wf.nodes.some((n) => n.name === name);
  if (wf.name === 'YT · Autopilot' && has('Upload · Call')) {
    // Walk from the trigger WITHOUT passing the approval wait or the Approved branch.
    const seen = reachable(wf, ['Weekly 09:00'], new Set(['Wait For Decision', 'Decision']));
    if (seen.has('Upload · Call')) fail(wf.name, 'the YouTube upload is reachable without human approval');
    const approved = ((out('Decision').main || [])[0] || []).map((t) => t.node);
    if (!reachable(wf, approved).has('Upload · Call')) fail(wf.name, 'the Approved branch does not reach the upload');
    // The Wait node has ONE output: a 6-day timeout resumes there with no Decision field,
    // which Normalize Decision records as 'expired' -> Decision's fallback port.
    const dec = out('Decision').main || [];
    if (!reachable(wf, (dec[3] || []).map((t) => t.node)).has('Email · Expired')) fail(wf.name, 'an expired review does not reach the Expired email');
  }
  if (wf.name === 'YT · Produce Video' && has('Job Status')) {
    const sw = (out('Job Status').main || []);
    const failedPorts = [2, 4]; // failed, fallback (404 / unknown)
    for (const i of failedPorts) {
      if (!reachable(wf, (sw[i] || []).map((t) => t.node)).has('Return Video')) fail(wf.name, 'Job Status output ' + i + ' does not reach Return Video');
    }
    if (!reachable(wf, ['Poll Limit?']).has('Return Video')) fail(wf.name, 'the poll limit does not reach Return Video');
  }
  console.log('  checked ' + file.padEnd(26) + wf.nodes.length + ' nodes');
}

// Length vs voice budget. Live run 2026-10-30: 513 words came to 3589 characters (7.0 per
// word), so a script at the top of the word target must still fit MAX_TTS_CHARS, or the gate
// blocks every script the writer gets right. The reviser must be told the target in numbers:
// "keep the same length rules" pointed at rules it never saw, and its rewrite stayed at 3589.
{
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'autopilot.config.json'), 'utf8')).runtime;
  const CHARS_PER_WORD = 7.0;
  // The gate's LENGTH check allows max x 1.1 (claim-gate.js); everything it allows must fit the
  // budget, or a script passes one check and fails the other (execution 791: 439 words, 3026 chars).
  const hi = Math.round(cfg.word_target.max * 1.1);
  if (hi * CHARS_PER_WORD > cfg.max_tts_chars) {
    fail('config', 'LENGTH allows ' + hi + ' words x ' + CHARS_PER_WORD + ' chars = ' + hi * CHARS_PER_WORD + ', over max_tts_chars ' + cfg.max_tts_chars);
  }
  const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.workflow.json'), 'utf8'));
  const reviser = script.nodes.find((n) => n.name === 'Revise Script').parameters.messages.messageValues[0].message;
  const span = cfg.word_target.min + ' to ' + cfg.word_target.max + ' words';
  if (!reviser.includes(span)) fail('YT · Build Script', 'the reviser prompt does not state the word target "' + span + '"');
}

// Judge -> editor rewrite: serious findings reach one rewrite, the rewrite is gated again, and
// every way out (fix not needed, rewrite failed, gate rejected it, recheck failed) reaches Finalize.
{
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.workflow.json'), 'utf8'));
  const name = 'YT · Build Script';
  const outs = (n, i) => ((wf.connections[n] || {}).main || [])[i] || [];
  const to = (n, i) => outs(n, i).map((t) => t.node);
  const need = (cond, msg) => { if (!cond) fail(name, msg); };
  const schema = JSON.parse((wf.nodes.find((n) => n.name === 'Judge Script · Schema') || { parameters: { inputSchema: '{}' } }).parameters.inputSchema);
  const sev = (((schema.properties || {}).findings || {}).items || { properties: {} }).properties.severity;
  need(sev && String(sev.enum) === 'fix,note', 'judge schema has no severity fix|note');
  need(to('Judge Script', 0).includes('Editor Fix Needed?'), 'Judge Script does not reach Editor Fix Needed?');
  need(to('Editor Fix Needed?', 0).includes('Revise · Editor'), 'a serious finding does not reach Revise · Editor');
  need(to('Editor Fix Needed?', 1).includes('Finalize Script'), 'no serious finding does not reach Finalize');
  need(to('Revise · Editor', 0).includes('Claim Gate · Editor'), 'the editor rewrite is not gated');
  need(to('Revise · Editor', 1).includes('Finalize Script'), 'a failed editor rewrite does not reach Finalize');
  need(to('Claim Gate · Editor', 0).includes('Editor Passed?'), 'Claim Gate · Editor does not reach Editor Passed?');
  need(to('Editor Passed?', 0).includes('Judge · Recheck'), 'an accepted rewrite is not rechecked');
  need(to('Editor Passed?', 1).includes('Finalize Script'), 'a rejected rewrite does not reach Finalize');
  need(to('Judge · Recheck', 0).includes('Finalize Script') && to('Judge · Recheck', 1).includes('Finalize Script'), 'Judge · Recheck does not reach Finalize on both outputs');
  need(!to('Judge Script', 0).includes('Finalize Script'), 'Judge Script still bypasses the editor check');
}

// $('X').first() with no branch argument resolves to the output that links X to the reading
// node. Where that link is ONLY an error output, it is empty on success and first() returns
// undefined (live execution 796, Finalize Script). Require first(0) there.
for (const file of fs.readdirSync(ROOT).filter((f) => f.endsWith('.workflow.json'))) {
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const into = (src, dst) => ((wf.connections[src] || {}).main || []).map((outs, i) => (outs || []).some((t) => t.node === dst) ? i : -1).filter((i) => i >= 0);
  // Names can reach $() through a variable (findingsOf('Judge Script')), so any node that names
  // an error-only parent must not call a bare first() anywhere.
  for (const n of wf.nodes) {
    const text = JSON.stringify(n.parameters || {});
    if (!/\.first\(\)/.test(text)) continue;
    for (const src of wf.nodes.map((x) => x.name)) {
      const outs = into(src, n.name);
      if (outs.length && !outs.includes(0) && text.includes("'" + src + "'")) {
        fail(wf.name, n.name + ' names \'' + src + '\' (linked here only by output ' + outs.join(',') + ') and calls a bare first(); use first(0)');
      }
    }
  }
}

// Live run 2026-10-30 (script copy 6b37x4Aibpcxinxz): the writer's 21-word intro was fine, the
// draft was blocked for a takeaway figure, and the reviser -- told to "keep the same structure"
// but never shown the rules -- rewrote the intro to 47 words with figures. Both rewrite steps
// must carry the writer's full rules and be told to copy untouched parts word for word.
{
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.workflow.json'), 'utf8'));
  const sys = (n) => ((wf.nodes.find((x) => x.name === n) || {}).parameters || { messages: { messageValues: [{ message: '' }] } }).messages.messageValues[0].message;
  const writer = sys('Write Script');
  const rules = writer.slice(writer.indexOf('Structure, exactly:'));
  for (const n of ['Revise Script', 'Revise · Editor']) {
    if (!rules.length || !sys(n).includes(rules)) fail('YT · Build Script', n + ' does not carry the writer rules');
    if (!/word for word/.test(sys(n).split('Structure, exactly:')[0])) fail('YT · Build Script', n + ' is not told to copy untouched parts word for word');
  }
}

// Finalize -> free storyboard pre-check -> one pacing rewrite -> gate -> pre-check again, and
// every way out reaches Return Script, the workflow's last node.
{
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.workflow.json'), 'utf8'));
  const to = (n, i) => (((wf.connections[n] || {}).main || [])[i] || []).map((t) => t.node);
  const need = (cond, msg) => { if (!cond) fail('YT · Build Script', msg); };
  need(to('Finalize Script', 0).includes('Pacing Check?'), 'Finalize Script does not reach Pacing Check?');
  need(to('Pacing Check?', 0).includes('Precheck Body') && to('Pacing Check?', 1).includes('Return Script'), 'Pacing Check? branches');
  need(to('Precheck Body', 0).includes('Storyboard Precheck'), 'Precheck Body does not reach Storyboard Precheck');
  need(to('Storyboard Precheck', 0).includes('Pacing OK?') && to('Storyboard Precheck', 1).includes('Return Script'), 'Storyboard Precheck outputs');
  need(to('Pacing OK?', 0).includes('Return Script') && to('Pacing OK?', 1).includes('Revise · Pacing'), 'Pacing OK? branches');
  need(to('Revise · Pacing', 0).includes('Claim Gate · Pacing') && to('Revise · Pacing', 1).includes('Return Script'), 'Revise · Pacing outputs');
  need(to('Claim Gate · Pacing', 0).includes('Pacing Gate Passed?'), 'Claim Gate · Pacing does not reach Pacing Gate Passed?');
  need(to('Pacing Gate Passed?', 0).includes('Precheck Body · Pacing') && to('Pacing Gate Passed?', 1).includes('Return Script'), 'Pacing Gate Passed? branches');
  need(to('Precheck Body · Pacing', 0).includes('Storyboard Precheck · Pacing'), 'second pre-check not wired');
  need(to('Storyboard Precheck · Pacing', 0).includes('Return Script') && to('Storyboard Precheck · Pacing', 1).includes('Return Script'), 'second pre-check outputs');
  const pre = wf.nodes.find((n) => n.name === 'Storyboard Precheck');
  need(pre && /\/video\/jobs\/precheck/.test(JSON.stringify(pre.parameters)), 'Storyboard Precheck does not call /video/jobs/precheck');
}

// A run woken by the wait tracker (the review's day-6 expiry) resumes with its ORIGINAL start
// time, and n8n cancels it at once if executionTimeout has elapsed (probe executions 811/812).
// Any positive limit is also capped at N8N's maxTimeout (3600 s), so the only setting under
// which "Email · Expired" can ever send is no limit at all.
{
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'main.workflow.json'), 'utf8'));
  const t = (wf.settings || {}).executionTimeout;
  if (t !== undefined && t > 0) fail('YT · Autopilot', 'executionTimeout ' + t + ' cancels a review that expires after ' + 'review_wait_days; use -1');
}

// Final review 2026-10-31: a failed preview download (worker blip, no preview.mp4) sent an item
// with no binary into the attaching Gmail node, which threw, so a rendered, QA-passed video
// never reached review. The failure path must still send a review (without the attachment)
// and wait for the decision.
{
  const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'main.workflow.json'), 'utf8'));
  const out = (name) => (wf.connections[name] || {}).main || [];
  const onFail = reachable(wf, (out('Download Preview')[1] || []).map((t) => t.node), new Set(['Mark Failed', 'Wait For Decision']));
  if (![...onFail].some((n) => (out(n)[0] || []).some((t) => t.node === 'Wait For Decision'))) {
    fail('YT · Autopilot', 'a failed preview download does not still send the review and wait for a decision');
  }
  for (const name of onFail) {
    const n = wf.nodes.find((x) => x.name === name);
    if (n && n.type === 'n8n-nodes-base.gmail' && n.parameters.options.attachmentsUi) fail('YT · Autopilot', '"' + name + '" attaches the preview on the path where its download failed');
  }
}

console.log(failures ? '\n' + failures + ' wiring failure(s)' : '\nwiring ok');
process.exitCode = failures ? 1 : 0;
