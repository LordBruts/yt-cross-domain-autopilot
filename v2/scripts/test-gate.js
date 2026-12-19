#!/usr/bin/env node
/**
 * Claim Gate suite. The gate's code is extracted from the GENERATED script.workflow.json
 * (node "Claim Gate"), so the test cannot drift from what deploys. Positive, negative and
 * real-payload cases: the hallucinated script from execution 654 must block on every
 * fabrication it contained.
 *
 *   node v2/scripts/test-gate.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'autopilot.config.json'), 'utf8'));
const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.workflow.json'), 'utf8'));
const GATE = wf.nodes.find((n) => n.name === 'Claim Gate').parameters.jsCode;
const RETRY = wf.nodes.find((n) => n.name === 'Claim Gate · Retry');
assert.ok(RETRY && RETRY.parameters.jsCode === GATE, 'the retry gate must run the same code');

const EVIDENCE = [
  { marker: 'E01', kind: 'study', citation: 'Smith J (2024). AI triage of chest radiographs. Radiology.', url: 'https://doi.org/10.1/a', year: 2024, design: 'systematic_review', source_id: 11 },
  { marker: 'E02', kind: 'study', citation: 'Lee K (2025). Worklist prioritisation. Eur Radiol.', url: 'https://doi.org/10.1/b', year: 2025, design: 'observational', source_id: 12 },
  { marker: 'N01', kind: 'news', citation: 'Radiology Business (2026-09-01). Hospital adds triage AI.', url: 'https://example.org/n1', year: 2026, design: 'news', source_id: 13 },
];

function gate(script, evidence = EVIDENCE) {
  const item = (json) => ({ json });
  const $input = { first: () => item({ output: script }), all: () => [item({ output: script })] };
  const $ = (name) => {
    if (name !== 'Start') throw new Error('unexpected node reference $(\'' + name + '\')');
    return { first: () => item({ config: CONFIG, evidence }) };
  };
  return new Function('$input', '$', GATE)($input, $)[0].json;
}

// ~75 words per section × 5 = 385 words of plain, cited narration.
const SENT = 'Radiographers still check positioning and exposure before any tool reads the film, and that check stays theirs';
const section = (i, extra = '') => ({
  title: 'Section ' + i,
  bullets: ['A point for section ' + i + ' [E01]', 'Another point'],
  notes: [SENT + ' [E01].', 'A triage model only changes the reading order of the worklist [E02].',
    'Hospitals are starting to install these tools in their reporting pipelines this year [N01].',
    'The reader still owns the report and the decision to escalate a finding that worries them.',
    extra || 'That division of work is the part to understand before anything else changes.'].join(' '),
});
const clean = () => ({
  title: 'AI triage in the X-ray room', subtitle: 'What changes for radiographers',
  intro_notes: 'AI triage tools now sit between the detector and the worklist.',
  sections: [1, 2, 3, 4, 5].map((i) => section(i)),
  takeaways: ['Triage changes the reading order, not who is responsible.', 'Image quality is still yours.'], takeaways_notes: 'Triage changes the reading order, not who is responsible.',
  seo: { title: 'AI triage for radiographers', description: 'What triage AI does.', tags: ['radiography', 'AI'] },
});

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('  ok   ' + name); } catch (e) { failures++; console.log('  FAIL ' + name + ': ' + e.message); }
}
const codes = (r, list = 'blocking') => r[list].map((x) => x.code);

test('clean 5-section script passes', () => {
  const r = gate(clean());
  assert.deepStrictEqual(r.blocking, [], JSON.stringify(r.blocking));
  assert.strictEqual(r.passed, true);
  assert.ok(r.words >= 306 && r.words <= 418, 'words ' + r.words);
});
test('test_references_renumbered_by_first_use', () => {
  const r = gate(clean());
  assert.deepStrictEqual(r.references.map((x) => [x.n, x.marker]), [[1, 'E01'], [2, 'E02'], [3, 'N01']]);
  assert.match(r.script.sections[0].notes, /\[1\]\./);
  assert.doesNotMatch(JSON.stringify(r.script), /\[E0|\[N0/);
  assert.deepStrictEqual(r.script.sections[0].refs, [1, 2, 3]);
  assert.strictEqual(r.references[0].source_id, 11);
});
test('test_unknown_marker_blocks', () => {
  const s = clean(); s.sections[0].notes += ' Something else entirely [E07].';
  assert.ok(codes(gate(s)).includes('UNKNOWN_MARKER'));
});
test('test_over_budget_blocks', () => {
  const s = clean(); s.sections[0].notes += ' ' + 'Padding words that make the narration far too long. '.repeat(60);
  assert.ok(codes(gate(s)).includes('NARRATION_BUDGET'));
});
test('test_word_count_out_of_range_blocks', () => {
  const s = clean(); s.sections = s.sections.slice(0, 5).map((x) => ({ ...x, notes: x.notes.split('.').slice(0, 2).join('.') + '.' }));
  assert.ok(codes(gate(s)).includes('LENGTH'));
});
test('test_uncited_statistic_blocks', () => {
  const s = clean(); s.sections[1].notes += ' Triage cut reporting delays by 40% in one hospital.';
  assert.ok(codes(gate(s)).includes('UNCITED_STATISTIC'));
});
test('cited statistic is allowed', () => {
  const s = clean(); s.sections[1].notes = s.sections[1].notes.replace('That division of work is the part to understand before anything else changes.', 'One review reported a 40% shorter wait for flagged films [E01].');
  assert.ok(!codes(gate(s)).includes('UNCITED_STATISTIC'));
});
// Live run 2026-10-30: the bullet "Only 16% extract transformative value" blocked although the
// narration beside it said "only 16% are extracting transformative value [1]".
test('bullet repeating a statistic its section cites is allowed', () => {
  const s = clean();
  s.sections[1].notes = s.sections[1].notes.replace('That division of work is the part to understand before anything else changes.', 'One review reported a 40% shorter wait for flagged films [E01].');
  s.sections[1].bullets = ['40% shorter wait for flagged films', 'Another point'];
  assert.ok(!codes(gate(s)).includes('UNCITED_STATISTIC'), JSON.stringify(gate(s).blocking));
});
test('bullet statistic the section does not cite still blocks', () => {
  const s = clean();
  s.sections[1].notes = s.sections[1].notes.replace('That division of work is the part to understand before anything else changes.', 'One review reported a 40% shorter wait for flagged films [E01].');
  s.sections[1].bullets = ['25% fewer missed fractures', 'Another point'];
  assert.ok(codes(gate(s)).includes('UNCITED_STATISTIC'));
});
test('bullet statistic cited only in another section still blocks', () => {
  const s = clean();
  s.sections[1].notes = s.sections[1].notes.replace('That division of work is the part to understand before anything else changes.', 'One review reported a 40% shorter wait for flagged films [E01].');
  s.sections[2].bullets = ['40% shorter wait for flagged films', 'Another point'];
  assert.ok(codes(gate(s)).includes('UNCITED_STATISTIC'));
});
// Final review 2026-10-31: the statistic rule matched digits only, so a spelled-out figure
// ("Thirty percent of radiographers...") passed uncited: the fabricated-percentage class itself.
const SPELLED = ['Thirty percent of radiographers already use these tools.', 'Twenty-five per cent of films were flagged.',
  'The tool doubled the number of flagged fractures.', 'Reporting became three times faster.',
  'Half of radiographers say they have used one.', 'One in five patients waited longer.', 'Detection improved threefold.'];
test('spelled-out statistic without a marker blocks', () => {
  for (const claim of SPELLED) {
    const s = clean(); s.sections[1].notes += ' ' + claim;
    assert.ok(codes(gate(s)).includes('UNCITED_STATISTIC'), claim);
  }
});
test('spelled-out statistic with a marker is allowed', () => {
  const s = clean(); s.sections[1].notes += ' Thirty percent of radiographers already use these tools [E01].';
  assert.ok(!codes(gate(s)).includes('UNCITED_STATISTIC'), JSON.stringify(gate(s).blocking));
});
test('ordinary words that only look like numbers do not block', () => {
  for (const ok of ['Half of the story is the workflow around the tool.', 'Each of the three checks stays with the radiographer.',
    'One tool can flag a film, and one person still reads it.', 'The check happens two times in a shift.']) {
    const s = clean(); s.sections[1].notes += ' ' + ok;
    assert.ok(!codes(gate(s)).includes('UNCITED_STATISTIC'), ok);
  }
});
// Live run 2026-10-30 (execution 791): the writer had the evidence pack and cited nothing; the
// reviser removed the one "research suggests" sentence and still cited nothing, and only the
// voice budget stopped a zero-reference script.
test('script citing fewer sources than min_relevant_sources blocks', () => {
  const s = clean();
  for (const x of s.sections) x.notes = x.notes.replace(/ \[(E02|N01)\]/g, '');
  const r = gate(s);
  assert.ok(codes(r).includes('TOO_FEW_SOURCES'), JSON.stringify(r.blocking));
});
test('script with no citations at all blocks', () => {
  const s = clean();
  for (const x of s.sections) { x.notes = x.notes.replace(/ \[[EN]\d+\]/g, ''); x.bullets = x.bullets.map((b) => b.replace(/ \[[EN]\d+\]/g, '')); }
  s.takeaways = s.takeaways.map((t) => t.replace(/ \[[EN]\d+\]/g, ''));
  assert.ok(codes(gate(s)).includes('TOO_FEW_SOURCES'));
});
test('over-budget narration says how many words to cut', () => {
  const s = clean();
  s.sections[0].notes += ' ' + Array(40).fill('Positioning stays with the radiographer in every case.').join(' ');
  const d = gate(s).blocking.find((x) => x.code === 'NARRATION_BUDGET');
  assert.ok(d && /cut at least \d+ words/.test(d.detail), JSON.stringify(d));
});
// Live test 2 (job ai-context-repeat-ctpa-v900-a1): a 53-word intro with decimals ran 21.6 s
// of ElevenLabs audio over a title page that changes only when a list is spoken, and the
// storyboard refused "nothing changes on screen for 16.6s" AFTER the voice had been paid for.
test('intro longer than intro_max_words blocks before any voice is paid for', () => {
  const s = clean();
  s.intro_notes = 'AI can detect pulmonary embolism on CTPA with pooled sensitivity of 0.88 and specificity of 0.86. But when a patient returns for a repeat scan after an initially negative result, the AI faces a different clinical question.';
  const d = gate(s).blocking.find((x) => x.code === 'INTRO_LENGTH');
  assert.ok(d && /cut at least \d+ words/.test(d.detail), JSON.stringify(gate(s).blocking));
});
test('short intro passes the intro check', () => {
  assert.ok(!codes(gate(clean())).includes('INTRO_LENGTH'));
});
// Live test 2 (job ai-context-repeat-ctpa-v901-a1): 25-word takeaways with markers gave the
// recap page nothing to draw for 22.9 s, and a 31-word sentence held section 6 still.
test('long takeaway blocks', () => {
  const s = clean(); s.takeaways[1] = 'Before deploying imaging AI, confirm it integrates prior results, scan indication and clinical trajectory into its logic.';
  assert.ok(codes(gate(s)).includes('TAKEAWAY_FORM'));
});
test('takeaway with a marker or a figure blocks', () => {
  const a = clean(); a.takeaways[0] = 'Triage changes the reading order [E01].';
  const b = clean(); b.takeaways[0] = 'AI finds 88% of emboli on CTPA.';
  assert.ok(codes(gate(a)).includes('TAKEAWAY_FORM'));
  assert.ok(codes(gate(b)).includes('TAKEAWAY_FORM'));
});
test('short plain takeaways pass', () => {
  assert.ok(!codes(gate(clean())).includes('TAKEAWAY_FORM'));
});
test('narration sentence over 30 words blocks', () => {
  const s = clean();
  s.sections[5 - 1].notes += ' Before deploying detection software ask whether the tool accesses prior imaging reports adjusts its threshold to the scan indication and handles repeat studies differently from first exams in your own busy department today.';
  assert.ok(codes(gate(s)).includes('SENTENCE_LENGTH'), JSON.stringify(gate(s).blocking));
});
test('test_invented_experience_blocks', () => {
  const s = clean(); s.sections[2].notes += ' At our hospital we deployed it last spring.';
  const c = codes(gate(s));
  assert.ok(c.includes('FIRST_PERSON_DEPLOYMENT') || c.includes('INVENTED_EXPERIENCE'), c.join(','));
});
test('first-person build claim blocks', () => {
  const s = clean(); s.sections[2].notes += ' I built an agent that writes the reports.';
  assert.ok(codes(gate(s)).includes('FIRST_PERSON_BUILD'));
});
test('uncited "a study found" blocks; cited one does not', () => {
  const s = clean(); s.sections[3].notes += ' A study found that triage helps.';
  assert.ok(codes(gate(s)).includes('UNSOURCED_STUDY_CLAIM'));
  const t = clean(); t.sections[3].notes += ' A study found that triage changed reading order [E02].';
  assert.ok(!codes(gate(t)).includes('UNSOURCED_STUDY_CLAIM'));
});
test('generic filler blocks', () => {
  const s = clean(); s.intro_notes = "Welcome back! Let's dive in. " + s.intro_notes;
  assert.ok(codes(gate(s)).includes('GENERIC_FILLER'));
});
test('test_radiologist_advisory_only', () => {
  const s = clean(); s.sections[4].notes += ' Radiologists read the flagged films first.';
  const r = gate(s);
  assert.ok(!codes(r).includes('PROFESSION_CONFUSION'));
  assert.ok(codes(r, 'advisory').includes('PROFESSION_CONFUSION'));
});
test('hype is advisory, not blocking', () => {
  const s = clean(); s.sections[4].notes += ' Some call it a game changer.';
  const r = gate(s);
  assert.ok(codes(r, 'advisory').includes('HYPE') && !codes(r).includes('HYPE'));
});
test('section count outside 5-7 blocks', () => {
  const s = clean(); s.sections = s.sections.concat([section(6), section(7), section(8)]);
  assert.ok(codes(gate(s)).includes('SECTION_COUNT'));
});
test('missing SEO title blocks', () => {
  const s = clean(); delete s.seo.title;
  assert.ok(codes(gate(s)).includes('SEO_TITLE'));
});
test('takeaways are spoken word for word (the storyboard shows only spoken text)', () => {
  const r = gate(clean());
  for (const t of r.script.takeaways) assert.ok(r.script.takeaways_notes.replace(/\s*\[[\d, ]+\]/g, '').includes(t.replace(/\s*\[[\d, ]+\]/g, '').replace(/[.!?]$/, '')), t);
  assert.match(r.script.takeaways_notes, /^To recap\./);
});
test('test_hallucinated_fixture_blocks (execution 654, real)', () => {
  const old = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'fixtures', 'hallucinated-script.json'), 'utf8'));
  const s = { title: 'Old', subtitle: '', intro_notes: old.script.hook,
    sections: old.script.body.map((b, i) => ({ title: 'Body ' + (i + 1), bullets: ['x'], notes: b })),
    takeaways: [], takeaways_notes: old.script.cta, seo: old.seo };
  const r = gate(s);
  const c = codes(r);
  for (const want of ['UNCITED_STATISTIC', 'FIRST_PERSON_DEPLOYMENT']) assert.ok(c.includes(want), 'missing ' + want + ' in ' + c.join(','));
  assert.strictEqual(r.passed, false);
  for (const k of old._known_violations.filter((v) => v.rule !== 'profession-confusion')) {
    assert.ok(r.blocking.some((b) => b.detail.includes(k.must_contain)), 'not blocked: ' + k.phrase);
  }
});

if (failures) { console.log('\n' + failures + ' gate test(s) failed'); process.exit(1); }
console.log('\nall gate tests passed');
