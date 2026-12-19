#!/usr/bin/env node
/**
 * Runs each Code-node body in code/ against mocked n8n globals. Inputs are REAL payloads
 * where one exists (fixtures/content-memory.json, fixtures/europepmc-core.json), per repo
 * CLAUDE.md: a hand-written fixture agrees with the bug. `$(name)` throws for any node
 * the test did not provide, so a body reading the wrong upstream node fails loudly.
 * (The claim gate has its own suite: test-gate.js.)
 *
 *   node v2/scripts/test-code.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const fixture = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8'));
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'autopilot.config.json'), 'utf8'));
const MEMORY = fixture('content-memory.json').row;
const EPMC = fixture('europepmc-core.json');

// errorLinked: nodes wired to the node under test ONLY by their error output. n8n then resolves
// $('X').first() with no branch argument to that (empty) error output and returns undefined
// (live execution 796), so the mock does the same; only first(0) reads the success output.
function run(files, { input = [{}], nodes = {}, errorLinked = [], resumeFormUrl = 'https://n8n.example/form/abc' } = {}) {
  const src = [].concat(files).map((f) => fs.readFileSync(path.join(ROOT, 'code', f), 'utf8')).join('\n');
  const item = (json) => ({ json });
  const $input = { first: () => item(input[0]), all: () => input.map(item), item: item(input[0]) };
  const $ = (name) => {
    if (!(name in nodes)) throw new Error('unexpected node reference $(\'' + name + '\')');
    const list = [].concat(nodes[name]);
    const branch = (b) => (b === undefined ? (errorLinked.includes(name) ? 1 : 0) : b);
    return { first: (b) => (branch(b) === 0 ? item(list[0]) : undefined), last: () => item(list[list.length - 1]), all: () => list.map(item), isExecuted: nodes[name] !== undefined };
  };
  const out = new Function('$input', '$', '$execution', '$now', src)($input, $, { id: '901', resumeFormUrl }, new Date('2026-10-30T09:00:00Z'));
  return out.map((i) => i.json);
}

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('  ok   ' + name); } catch (e) { failures++; console.log('  FAIL ' + name + ': ' + e.message); }
}
const start = (extra = {}) => ({ config: CONFIG, ...extra });

// ------------------------------------------------------------- topic ---
const topicOut = (o) => ({ output: { topic_key: 'AI Triage: Chest X-ray!', title_hint: 'AI triage for chest X-ray', angle: 'a',
  ai_side: 'b', radiography_side: 'c', search_terms: ['artificial intelligence', 'chest radiograph'], archive_refs: [1, 9], ...o } });
const topicNodes = (recent = []) => ({ 'Postgres · Content Memory': MEMORY, 'Postgres · Recent Topics': { recent } });

test('normalize-topic: maps archive refs to real archive rows, kebab key', () => {
  const [t] = run('normalize-topic.js', { input: [topicOut()], nodes: topicNodes() });
  assert.strictEqual(t.ok, true);
  assert.strictEqual(t.topic_key, 'ai-triage-chest-x-ray');
  assert.deepStrictEqual(t.archive_items.map((a) => a.title), [MEMORY.facts[0].title, MEMORY.facts[8].title]);
});
test('normalize-topic: drops unknown archive refs', () => {
  const [t] = run('normalize-topic.js', { input: [topicOut({ archive_refs: [1, 9, 99, 0] })], nodes: topicNodes() });
  assert.strictEqual(t.archive_items.length, 2);
});
test('normalize-topic: rejects a topic used in the last 12 weeks', () => {
  const [t] = run('normalize-topic.js', { input: [topicOut()], nodes: topicNodes(['ai-triage-chest-x-ray']) });
  assert.strictEqual(t.ok, false);
  assert.match(t.reason, /12 weeks/);
});
test('normalize-topic: rejects a one-sided topic (no radiography item)', () => {
  const [t] = run('normalize-topic.js', { input: [topicOut({ archive_refs: [1, 2] })], nodes: topicNodes() });
  assert.strictEqual(t.ok, false);
  assert.match(t.reason, /both/);
});

// ---------------------------------------------------------- research ---
test('build-search-requests: at most 4 queries, year floor clamped, encoded', () => {
  const plan = { output: { year_floor: 1800, queries: ['a', 'b', 'c', 'd', 'e', 'a'].map((q) => ({ query: q + ' radiography' })) } };
  const items = run('build-search-requests.js', { input: [plan], nodes: { Start: start() } });
  assert.strictEqual(items.length, 4);
  assert.match(decodeURIComponent(items[0].url), /PUB_YEAR:\[2016 TO 2026\]/);
  assert.match(items[0].url, /resultType=core/);
});

const archive = MEMORY.facts.slice(0, 2);
const packStart = () => start({ topic: { topic_key: 't', archive_items: archive } });
test('build-evidence-pack: E markers by rank, N markers by archive order (real payloads)', () => {
  const [p] = run('build-evidence-pack.js', { input: [EPMC], nodes: { Start: packStart() } });
  assert.strictEqual(p.counts.news, 2);
  assert.ok(p.counts.studies >= 1);
  assert.strictEqual(p.evidence[0].marker, 'E01');
  assert.deepStrictEqual(p.evidence.filter((e) => e.kind === 'news').map((e) => e.marker), ['N01', 'N02']);
  assert.strictEqual(p.evidence.find((e) => e.marker === 'N01').url, archive[0].url);
});
test('build-evidence-pack: APA-style citations the storyboard can parse (study and news)', () => {
  const [p] = run('build-evidence-pack.js', { input: [EPMC], nodes: { Start: packStart() } });
  // boards.py short_citation(): "Surname, I., & Surname, I. (2024). Title. Journal."
  const APA = /^(.+?)\s*\((\d{4})[^)]*\)\.\s*(.+?)\.\s+([^.]+?)\.(?:\s|$)/;
  for (const e of p.evidence) assert.match(e.citation, APA, e.citation);
  const s = p.evidence.find((e) => e.kind === 'study');
  assert.match(s.citation, /^[A-Z][A-Za-z' -]+, [A-Z]\./, s.citation);
  const n = p.evidence.find((e) => e.kind === 'news');
  assert.ok(n.citation.startsWith(archive[0].source + ' ('), n.citation);
});
test('build-evidence-pack: dedupe by DOI then PMID across queries', () => {
  const [p] = run('build-evidence-pack.js', { input: [EPMC, EPMC], nodes: { Start: packStart() } });
  const keys = p.evidence.filter((e) => e.kind === 'study').map((e) => e.source_key);
  assert.strictEqual(new Set(keys).size, keys.length);
});
test('build-evidence-pack: HTML and xref stripped from abstracts', () => {
  const dirty = JSON.parse(JSON.stringify(EPMC));
  dirty.resultList.result[0].abstractText = '<h4>Objective</h4>To test<xref ref-type="bibr">12</xref> things.';
  const [p] = run('build-evidence-pack.js', { input: [dirty], nodes: { Start: packStart() } });
  for (const e of p.evidence) assert.doesNotMatch(e.summary, /<|>|\b12 things/);
});
test('build-evidence-pack: zero results and zero news give an empty pack (no throw)', () => {
  const [p] = run('build-evidence-pack.js', { input: [{ error: { message: 'timeout' } }], nodes: { Start: start({ topic: { archive_items: [] } }) } });
  assert.deepStrictEqual(p.counts, { studies: 0, news: 0 });
});

// ---------------------------------------------------------- analysis ---
const EVIDENCE = [{ marker: 'E01', kind: 'study' }, { marker: 'E02', kind: 'study' }, { marker: 'N01', kind: 'news' }, { marker: 'N02', kind: 'news' }, { marker: 'N03', kind: 'news' }];
const analyse = (sources, evidence = EVIDENCE) =>
  run('apply-analysis.js', { input: [{ output: { sources, angle: 'x', rationale: 'y' } }], nodes: { Start: start({ evidence }) } })[0];
test('apply-analysis: produce with 3 relevant incl. a study', () => {
  const r = analyse([{ marker: 'E01', relevance: 'high' }, { marker: 'N01', relevance: 'medium' }, { marker: 'N02', relevance: 'high' }]);
  assert.strictEqual(r.produce, true);
  assert.deepStrictEqual(r.relevant_markers, ['E01', 'N01', 'N02']);
});
test('apply-analysis: three news items only is not produced', () => {
  const r = analyse(['N01', 'N02', 'N03'].map((marker) => ({ marker, relevance: 'high' })));
  assert.strictEqual(r.produce, false);
  assert.match(r.reason, /study/);
});
test('apply-analysis: empty pack is not produced', () => {
  const r = analyse([], []);
  assert.strictEqual(r.produce, false);
});
test('apply-analysis: a marker the model invented is ignored', () => {
  const r = analyse([{ marker: 'E09', relevance: 'high' }, { marker: 'E01', relevance: 'high' }, { marker: 'N01', relevance: 'high' }]);
  assert.deepStrictEqual(r.relevant_markers, ['E01', 'N01']);
  assert.strictEqual(r.produce, false);
});

// ------------------------------------------------------------- video ---
const GATE = {
  passed: true,
  script: { title: 'AI triage', subtitle: 's', intro_notes: 'Intro.', takeaways: ['t'], takeaways_notes: 'T.',
    sections: [{ title: 'S1', bullets: ['Point one [1]', 'Point two'], notes: 'N [1].', refs: [1] }] },
  references: [{ n: 1, marker: 'E01', citation: 'A (2025). T.', url: 'https://doi.org/x', year: 2025, design: 'rct', source_id: 7, kind: 'study' }],
};
const videoStart = (o = {}) => start({ gate: GATE, version_id: 3, video_version: 2, topic_key: 'AI Triage: Chest X-ray, a very long topic key that keeps going and going past sixty', ...o });
test('build-video-job: refs numeric, bullets verbatim, slug kebab ≤ 60', () => {
  const [j] = run('build-video-job.js', { input: [{}], nodes: { Start: videoStart() } });
  assert.deepStrictEqual(j.body.sections[0].refs, [1]);
  assert.deepStrictEqual(j.body.sections[0].bullets, ['Point one [1]', 'Point two']);
  assert.ok(j.body.slug.length <= 60 && /^[a-z0-9-]+$/.test(j.body.slug));
  assert.strictEqual(j.body.brand, 'radiography');
  assert.strictEqual(j.body.references[0].n, 1);
  assert.strictEqual(j.body.version, 2);
});
test('build-video-job: attempt comes from next_attempt when looping', () => {
  const [j] = run('build-video-job.js', { input: [{ next_attempt: 3 }], nodes: { Start: videoStart() } });
  assert.strictEqual(j.body.attempt, 3);
});
test('return-video: done maps file urls', () => {
  const files = ['final.mp4', 'preview.mp4', 'thumbnail.png'].map((f) => ({ filename: f, url: 'http://w/' + f }));
  const [r] = run('return-video.js', { input: [{ status: 'done', job_id: 'j', attempt: 1, files, qa_result: 'pass', tts_provider: 'elevenlabs' }], nodes: {} });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.files.preview_url, 'http://w/preview.mp4');
});
test('return-video: a 404 means the worker lost the job', () => {
  const [r] = run('return-video.js', { input: [{ error: { message: '404 - {"detail":"unknown job"}' } }], nodes: {} });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /lost the job/);
});
test('return-video: poll limit is a timeout failure', () => {
  const [r] = run('return-video.js', { input: [{ status: 'running', poll_timeout: true }], nodes: {} });
  assert.deepStrictEqual([r.ok, r.status], [false, 'failed']);
  assert.match(r.error, /timed out/);
});

// ------------------------------------------------------------ upload ---
const descStart = (provider) => start({ gate: { ...GATE, script: { ...GATE.script, seo: { title: 'T'.repeat(120), description: 'About.', tags: ['ai', 'radiography'] } } }, video: { tts_provider: provider } });
test('build-description: attribution only when ElevenLabs voiced it', () => {
  const [a] = run(['description-lib.js', 'build-description.js'], { nodes: { Start: descStart('elevenlabs') } });
  const [b] = run(['description-lib.js', 'build-description.js'], { nodes: { Start: descStart('edge') } });
  assert.match(a.description, /ElevenLabs/);
  assert.doesNotMatch(b.description, /ElevenLabs/);
  assert.match(a.description, /Sources:\n1\. A \(2025\)\. T\. https:\/\/doi\.org\/x/);
  assert.ok(a.title.length <= 100);
});

// Final review 2026-10-31: YouTube rejects < and > in a title or description, and study titles
// carry them ("<5 mSv"), so an approved video would fail at upload.
test('build-description: no angle brackets reach YouTube', () => {
  const st = start({ gate: { ...GATE, references: [{ ...GATE.references[0], citation: 'A (2025). Dose <5 mSv vs >10 mSv.' }],
    script: { ...GATE.script, seo: { title: 'Dose <5 mSv', description: 'Under <5 mSv.', tags: [] } } }, video: { tts_provider: 'edge' } });
  const [d] = run(['description-lib.js', 'build-description.js'], { nodes: { Start: st } });
  assert.doesNotMatch(d.title + d.description, /[<>]/);
  assert.match(d.title, /5 mSv/);
  assert.match(d.description, /10 mSv/);
});

// ------------------------------------------------------------ review ---
const decide = (data) => run('normalize-decision.js', { input: [data], nodes: {} })[0];
test('normalize-decision: the three form values', () => {
  assert.strictEqual(decide({ Decision: 'Approve and upload' }).decision, 'approve');
  assert.strictEqual(decide({ Decision: 'Request changes', Comments: 'x' }).decision, 'changes');
  assert.strictEqual(decide({ data: { Decision: 'Regenerate video' } }).decision, 'regenerate');
});
test('normalize-decision: a timed-out wait is expired, never approval', () => {
  assert.strictEqual(decide({ some: 'item' }).decision, 'expired');
});
test('build-review-message: shows voice provider and fallback reason', () => {
  const [m] = run(['email-kit.js', 'description-lib.js', 'build-review-message.js'], {
    nodes: {
      Config: CONFIG, 'Create Video': { version_id: 3, video_version: 1, title: 'AI triage' },
      'Build Script': { ...GATE, script: { ...GATE.script, seo: { title: 'AI triage', description: 'D', tags: [] } }, advisory: [{ code: 'HYPE', detail: 'game changer' }],
        claims: [{ section_no: 1, text: 'N [1].', markers: ['E01'], status: 'cited' }] },
      'Produce Video': { ok: true, attempt: 1, qa_result: 'pass', tts_provider: 'edge', tts_fallback_reason: 'quota_exceeded', transcript_source: 'tts_timings', render_seconds: 120, files: {} },
    },
  });
  assert.match(m.html, /edge-tts/);
  assert.match(m.html, /quota_exceeded/);
  assert.match(m.html, /https:\/\/n8n\.example\/form\/abc/);
  assert.match(m.subject, /AI triage/);
});

// ---------------------------------------------------------- finalize ---
// The judge's serious findings (severity "fix") trigger ONE editor rewrite, which must pass
// the claim gate again; a rejected rewrite falls back to the version that already passed.
const gateOk = (extra = {}) => ({ passed: true, blocking: [], advisory: [], references: [{ n: 1, marker: 'E01' }], claims: [], words: 380, narration_chars: 2400, script: { title: 'T' }, ...extra });
const judged = (...f) => ({ output: { findings: f } });
const FIX = { quote: 'D-dimer rules out high levels', why: 'Medically wrong.', severity: 'fix' };
const NOTE = { quote: 'all studies to date', why: 'Overstated.', severity: 'note' };
const finalNodes = (o) => ({ 'Claim Gate': gateOk(), 'Claim Gate · Retry': undefined, 'Judge Script': judged(NOTE),
  'Claim Gate · Editor': undefined, 'Judge · Recheck': undefined, ...o });

test('finalize: reads the judge through its success output although only its error output is wired here', () => {
  const [f] = run('finalize-script.js', { errorLinked: ['Judge Script'], nodes: finalNodes({
    'Judge Script': judged(FIX), 'Claim Gate · Editor': gateOk({ words: 413 }), 'Judge · Recheck': judged(NOTE) }) });
  assert.strictEqual(f.edited, true);
  assert.deepStrictEqual(f.editor_fixes.map((x) => x.quote), [FIX.quote]);
});
test('finalize: notes only -> no editor rewrite, notes stay advisory', () => {
  const [f] = run('finalize-script.js', { nodes: finalNodes() });
  assert.strictEqual(f.passed, true);
  assert.strictEqual(f.edited, false);
  assert.deepStrictEqual(f.advisory.map((a) => a.code), ['EDITOR']);
});
test('finalize: accepted editor rewrite is the result, rechecked findings replace the old ones', () => {
  const [f] = run('finalize-script.js', { nodes: finalNodes({
    'Judge Script': judged(FIX, NOTE),
    'Claim Gate · Editor': gateOk({ words: 371, script: { title: 'T2' } }),
    'Judge · Recheck': judged({ quote: 'x', why: 'minor', severity: 'note' }) }) });
  assert.strictEqual(f.edited, true);
  assert.strictEqual(f.words, 371);
  assert.strictEqual(f.script.title, 'T2');
  assert.deepStrictEqual(f.editor_fixes.map((x) => x.quote), [FIX.quote]);
  assert.deepStrictEqual(f.advisory.map((a) => a.detail.split(' — ')[0]), ['x']);
});
test('finalize: rewrite blocked by the gate -> previous passing version kept, rejection reported', () => {
  const [f] = run('finalize-script.js', { nodes: finalNodes({
    'Judge Script': judged(FIX),
    'Claim Gate · Editor': { passed: false, blocking: [{ code: 'LENGTH', where: 'script', detail: '450 words' }], advisory: [] } }) });
  assert.strictEqual(f.passed, true);
  assert.strictEqual(f.edited, false);
  assert.strictEqual(f.words, 380);
  const c = f.advisory.map((a) => a.code);
  assert.ok(c.includes('EDITOR_FIX') && c.includes('EDITOR_REWRITE_REJECTED'), c.join(','));
});
test('finalize: a serious finding the rewrite did not clear stays visible as EDITOR_FIX', () => {
  const [f] = run('finalize-script.js', { nodes: finalNodes({
    'Judge Script': judged(FIX), 'Claim Gate · Editor': gateOk(), 'Judge · Recheck': judged(FIX) }) });
  assert.ok(f.advisory.some((a) => a.code === 'EDITOR_FIX'));
});

// ------------------------------------------------------ pacing check ---
// After Finalize, the worker's free storyboard pre-check runs; pacing problems get ONE rewrite,
// gated and pre-checked again, before any voice is paid for (live test 2, job v901).
const SCRIPT = { title: 'T', subtitle: 'S', intro_notes: 'I.', sections: [{ title: 'A', bullets: ['b'], notes: 'N [1].', refs: [1] }],
  takeaways: ['Short lesson.'], takeaways_notes: 'To recap. Short lesson.' };
const fin = (extra = {}) => gateOk({ ok: true, revised: false, edited: false, editor_fixes: [], script: SCRIPT,
  advisory: [{ code: 'EDITOR', where: 'judge', detail: 'q — w' }], ...extra });
const PROBLEM = 'nothing new on screen for about 22 s in the takeaways: make each takeaway one short sentence';
const paceNodes = (o) => ({ 'Finalize Script': fin(), 'Storyboard Precheck': undefined, 'Claim Gate · Pacing': undefined,
  'Storyboard Precheck · Pacing': undefined, ...o });

test('precheck-body: same package the video job sends', () => {
  const [b] = run('precheck-body.js', { input: [fin()], nodes: { Start: start() } });
  const [v] = run('build-video-job.js', { input: [{}], nodes: { Start: start({ gate: fin(), topic_key: 'x', video_version: 1 }) } });
  for (const k of ['brand', 'title', 'intro_notes', 'sections', 'takeaways', 'takeaways_notes', 'references', 'references_notes']) {
    assert.deepStrictEqual(b.body[k], v.body[k], k);
  }
});
test('return-script: blocked script passes through untouched', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({ 'Finalize Script': fin({ passed: false, blocking: [{ code: 'LENGTH' }] }) }) });
  assert.strictEqual(r.passed, false);
  assert.deepStrictEqual(r.blocking.map((b) => b.code), ['LENGTH']);
});
test('return-script: paced script passes with the check recorded', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({ 'Storyboard Precheck': { ok: true, problems: [] } }) });
  assert.strictEqual(r.passed, true);
  assert.strictEqual(r.pacing, 'ok');
});
test('return-script: accepted pacing rewrite becomes the result', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({
    'Storyboard Precheck': { ok: false, problems: [PROBLEM] },
    'Claim Gate · Pacing': gateOk({ words: 360, script: { ...SCRIPT, takeaways: ['Shorter.'] } }),
    'Storyboard Precheck · Pacing': { ok: true, problems: [] } }) });
  assert.strictEqual(r.passed, true);
  assert.strictEqual(r.pacing, 'rewritten');
  assert.strictEqual(r.words, 360);
  assert.deepStrictEqual(r.script.takeaways, ['Shorter.']);
  assert.ok(r.advisory.some((a) => a.code === 'EDITOR'), 'judge notes kept for the reviewer');
});
test('return-script: pacing still failing blocks before any voice is paid for', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({
    'Storyboard Precheck': { ok: false, problems: [PROBLEM] },
    'Claim Gate · Pacing': gateOk(),
    'Storyboard Precheck · Pacing': { ok: false, problems: ['still 18 s in section A'] } }) });
  assert.strictEqual(r.passed, false);
  assert.deepStrictEqual(r.blocking.map((b) => [b.code, b.detail]), [['STORYBOARD_PACING', 'still 18 s in section A']]);
});
test('return-script: pacing rewrite rejected by the gate blocks with both reasons', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({
    'Storyboard Precheck': { ok: false, problems: [PROBLEM] },
    'Claim Gate · Pacing': { passed: false, blocking: [{ code: 'TOO_FEW_SOURCES', where: 'script', detail: '2' }], advisory: [] } }) });
  assert.strictEqual(r.passed, false);
  assert.deepStrictEqual(r.blocking.map((b) => b.code).sort(), ['STORYBOARD_PACING', 'TOO_FEW_SOURCES']);
});
test('return-script: pre-check unreachable -> script passes, reviewer told (worker re-checks before voicing)', () => {
  const [r] = run('return-script.js', { nodes: paceNodes({ 'Storyboard Precheck': [] }) });
  assert.strictEqual(r.passed, true);
  assert.ok(r.advisory.some((a) => a.code === 'PRECHECK_UNAVAILABLE'));
});

if (failures) { console.log('\n' + failures + ' code test(s) failed'); process.exit(1); }
console.log('\nall code tests passed');
