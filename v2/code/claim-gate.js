// Why Code: the deterministic control between an AI-written script and anything a person is asked to approve; zero LLM calls, rules no native node can express.
// n8n Code node: "Claim Gate" and "Claim Gate · Retry"   (YT · Build Script) — same code.
//
// GymRamp's Citation & Claim Gate (code/citation-gate.js) plus the YT Autopilot's
// fabrication checks (Editorial Checks, after execution 654 invented "At our facility,
// we implemented an AI agent... a 30% decrease"):
//
// 1. Citations. Writers cite only with evidence markers ([E01] studies, [N01] news). Unknown
//    markers block; real ones are renumbered [1], [2]... by first appearance and the
//    reference list is COMPUTED from the evidence rows — an invented reference cannot exist.
// 2. Claims. Every narrated sentence is stored as cited / uncited / blocked with its markers.
// 3. Forbidden claim classes block outright instead of being fact-checked: uncited
//    statistics, uncited "a study found", invented first-person deployments or builds,
//    author-year citations the writer made up, cure promises, generic YouTube filler.
// 4. Structure and budget — 5-7 sections, word target, narration characters — are checked
//    BEFORE any voice credit is spent.
// Blocking findings stop production; advisory findings travel to the reviewer.

const start = $('Start').first().json;
const rt = start.config.runtime;
const raw = $input.first().json || {};
const script = raw.output && typeof raw.output === 'object' ? raw.output : raw;
const evidence = start.evidence || [];
const byMarker = new Map(evidence.map((e) => [e.marker, e]));

const blocking = [];
const advisory = [];
const flag = (list, code, where, detail) => list.push({ code, where, detail: String(detail).slice(0, 300) });

// ------------------------------------------------------------- markers ----
const order = [];
const GROUP = /\[\s*([EN]\d{1,3}(?:\s*[,;&]\s*[EN]\d{1,3})*)\s*\]/gi;
const norm = (m) => m[0].toUpperCase() + String(parseInt(m.slice(1), 10)).padStart(2, '0');
function resolve(text, where) {
  const found = [];
  const out = String(text || '').replace(GROUP, (_, inner) => {
    const nums = [];
    for (const part of inner.split(/[,;&]/)) {
      const m = norm(part.trim());
      if (!byMarker.has(m)) { flag(blocking, 'UNKNOWN_MARKER', where, m + ' is not in the evidence pack'); continue; }
      if (!order.includes(m)) order.push(m);
      if (!found.includes(m)) found.push(m);
      nums.push(order.indexOf(m) + 1);
    }
    return nums.length ? '[' + [...new Set(nums)].sort((a, b) => a - b).join(', ') + ']' : '';
  });
  return { text: out.replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim(), markers: found };
}
// A marker after the full stop ("...film. [E02]") would cite the NEXT sentence; move it back.
const TRAILING = /([.!?])\s*(\[\s*[EN]\d{1,3}(?:\s*[,;&]\s*[EN]\d{1,3})*\s*\])/gi;
const tidy = (t) => String(t || '').replace(TRAILING, ' $2$1');
const sentences = (t) => tidy(t).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const hasMarker = (s) => /\[\s*[EN]\d{1,3}/i.test(s);
const spoken = (t) => String(t || '').replace(/\[[^\]]*\]/g, '').replace(/\s{2,}/g, ' ').trim();

// --------------------------------------------------------- claim rules ----
// Spelled-out figures are statistics too ("Thirty percent", "doubled", "one in five").
const NUMW = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)';
const SPELLED_STAT = new RegExp('\\b' + NUMW + '(?:[- ]' + NUMW + ')?\\s+per\\s?cent\\b' +
  '|\\b(?:two|three|four|five|six|ten)[- ]?fold\\b' +
  '|\\b(?:doubled|tripled|quadrupled|halved)\\b' +
  '|\\b(?:twice|' + NUMW + '\\s+times)\\s+(?:as|more|less|faster|slower|higher|lower|fewer|better|worse|longer|shorter)\\b' +
  '|\\bone\\s+in\\s+' + NUMW + '\\b' +
  '|\\b(?:half|a\\s+third|a\\s+quarter|two[- ]thirds|three[- ]quarters)\\s+of\\s+(?:all\\s+|the\\s+)?[a-z]+s\\b', 'i');
const NEGATED = /\b(not|never|no|nor|isn't|aren't|without|rather than|instead of)\s+(?:\w+\s+){0,3}(cures?|curing|guarantee[sd]?|miracle|clinically|scientifically|proven)\b/i;
const RULES = [
  { code: 'UNCITED_STATISTIC', re: /\d+(?:\.\d+)?\s?(?:%|percent\b)|\b\d+(?:\.\d+)?[- ]fold\b|\bp\s?[<=]\s?0?\.\d+|\b(?:a|an)\s+\d+(?:\.\d+)?\s*(?:%|percent)?\s*(?:decrease|increase|reduction|improvement|drop|rise)\b/i,
    level: (cited) => (cited ? null : 'blocking') },
  { code: 'UNCITED_STATISTIC', re: SPELLED_STAT, level: (cited) => (cited ? null : 'blocking') },
  { code: 'UNSOURCED_STUDY_CLAIM', re: /\b(?:a\s+(?:new\s+)?study|studies\s+(?:show|found|suggest)|research\s+(?:shows|found|suggests)|according\s+to\s+[^.]{0,40}(?:study|paper|trial|report))\b/i,
    level: (cited) => (cited ? null : 'blocking') },
  { code: 'FIRST_PERSON_DEPLOYMENT', re: /\b(?:at|in)\s+(?:our|my)\s+(?:facility|hospital|department|trust|clinic|practice|site|unit)\b|\bwe\s+(?:implemented|deployed|rolled\s+out|installed|introduced)\b/i, level: () => 'blocking' },
  { code: 'FIRST_PERSON_BUILD', re: /\b(?:I|we)\s+(?:just\s+|recently\s+)?(?:built|made|created|developed|designed|coded|wrote|set\s+up|wired\s+up|put\s+together|automated|shipped|launched)\b/, level: () => 'blocking' },
  { code: 'INVENTED_EXPERIENCE', re: /\b(?:our|my)\s+(?:patients?|clients?|radiographers|team|colleagues)\b|\bI(?:'ve| have)\s+(?:seen|used|treated|worked)\b|\bfirst-hand\b/i, level: () => 'blocking' },
  { code: 'FREETEXT_CITATION', re: /\(([A-Z][A-Za-z'’-]+(?:\s+et al\.?|\s*(?:&|and)\s*[A-Z][A-Za-z'’-]+)?),?\s+(?:19|20)\d{2}[a-z]?\)/, level: () => 'blocking' },
  { code: 'CURE_PROMISE', re: /\b(cures?|curing|guarantee[sd]?|miracle|clinically proven|scientifically proven|proven to|100% accurate|never fails|always works|eliminates all)\b/i,
    level: (cited, s) => (NEGATED.test(s) ? null : 'blocking') },
  { code: 'GENERIC_FILLER', re: /\b(?:in\s+today'?s\s+video|let'?s\s+dive\s+(?:in|into)|buckle\s+up|without\s+further\s+ado|in\s+this\s+video,?\s+(?:I|we)|welcome\s+back|smash\s+(?:that|the)\s+like)\b/i, level: () => 'blocking' },
  { code: 'HYPE', re: /\b(?:game[- ]?changer|revolutioni[sz]e|the\s+future\s+is\s+bright|unlock\s+the\s+power|next\s+level|cutting[- ]edge|paradigm\s+shift)\b/i, level: () => 'advisory' },
  // "Radiologist" is legitimate vocabulary; it is wrong only when it addresses the audience
  // (radiographers). Advisory, so a person decides.
  { code: 'PROFESSION_CONFUSION', re: /\bradiologists?\b/i, level: () => 'advisory' },
];
const CLAIMISH = /\b(improv|reduc|increas|decreas|enhanc|boost|lower|accelerat|effective|benefit|evidence|stud(?:y|ies)|research|trial|found|shown|showed|demonstrat|associated|linked|accura|sensitiv|specific)\w*/i;

// A bullet is an on-screen fragment and carries no marker. Its figures count as cited when the
// same section's narration states every one of them in a cited sentence.
const figures = (s) => String(s).match(/\d+(?:\.\d+)?/g) || [];

const claims = [];
function checkText(text, where, sectionNo, isNarration, citedFigures) {
  const out = [];
  for (const s of sentences(text)) {
    const f = figures(s);
    const cited = hasMarker(s) || (citedFigures && f.length > 0 && f.every((n) => citedFigures.has(n)));
    let status = cited ? 'cited' : null;
    for (const rule of RULES) {
      if (!rule.re.test(s)) continue;
      const level = rule.level(cited, s);
      if (!level) continue;
      flag(level === 'blocking' ? blocking : advisory, rule.code, where, s);
      if (level === 'blocking') status = 'blocked';
    }
    const r = resolve(s, where);
    if (isNarration) {
      if (!status && CLAIMISH.test(s)) { status = 'uncited'; flag(advisory, 'UNCITED_CLAIM', where, s); }
      if (status) claims.push({ section_no: sectionNo, text: r.text, markers: r.markers, status });
    }
    out.push(r);
  }
  return { text: out.map((r) => r.text).join(' '), markers: [...new Set(out.flatMap((r) => r.markers))] };
}

// ------------------------------------------------------------- script -----
const secMin = Number(rt.sections.min), secMax = Number(rt.sections.max);
const rawSections = Array.isArray(script.sections) ? script.sections : [];
if (rawSections.length < secMin || rawSections.length > secMax) {
  flag(blocking, 'SECTION_COUNT', 'script', rawSections.length + ' sections (allowed ' + secMin + '-' + secMax + ')');
}
const intro = checkText(script.intro_notes, 'intro', 0, true);
const sections = rawSections.map((s, i) => {
  const where = 'section ' + (i + 1);
  if (!s || !String(s.title || '').trim()) flag(blocking, 'SECTION_INVALID', where, 'missing title');
  if (!String((s && s.notes) || '').trim()) flag(blocking, 'SECTION_INVALID', where, 'no narration');
  const notes = checkText(s && s.notes, where, i + 1, true);
  const citedFigures = new Set(sentences(s && s.notes).filter(hasMarker).flatMap(figures));
  const bullets = (Array.isArray(s && s.bullets) ? s.bullets : []).map((b) => checkText(b, where + ' bullet', i + 1, false, citedFigures));
  if (!bullets.length) flag(blocking, 'SECTION_INVALID', where, 'no on-screen points');
  const markers = new Set([...bullets.flatMap((b) => b.markers), ...notes.markers]);
  return { title: String((s && s.title) || '').trim(), bullets: bullets.map((b) => b.text), notes: notes.text,
    refs: [...markers].map((m) => order.indexOf(m) + 1).sort((a, b) => a - b) };
});
const takeaways = (Array.isArray(script.takeaways) ? script.takeaways : []).map((t) => checkText(t, 'takeaways', sections.length + 1, false).text);

// Pacing. The storyboard draws one visual per sentence only when it finds something to draw,
// and refuses 14 s with nothing new on screen (live test 2: a 31-word sentence held a section
// still; 25-word takeaways with markers left the recap empty for 22.9 s). A takeaway is the
// lesson, not the evidence: short, no marker, no figure -- the sections carry the citations.
(Array.isArray(script.takeaways) ? script.takeaways : []).forEach((t, i) => {
  const why = [];
  const n = spoken(t).split(/\s+/).filter(Boolean).length;
  if (n > 15) why.push(n + ' words (at most 15)');
  if (hasMarker(t)) why.push('a citation marker');
  if (figures(spoken(t)).length) why.push('a figure');
  if (why.length) flag(blocking, 'TAKEAWAY_FORM', 'takeaway ' + (i + 1), String(t).trim() + ' -- has ' + why.join(', ') + '; make it one short plain sentence');
});
[['intro', script.intro_notes], ...rawSections.map((x, i) => ['section ' + (i + 1), x && x.notes])].forEach(([where, text]) => {
  for (const st of sentences(text)) {
    const n = spoken(st).split(/\s+/).filter(Boolean).length;
    if (n > 30) flag(blocking, 'SENTENCE_LENGTH', where, n + ' words in one sentence (at most 30); split it: ' + st.slice(0, 80));
  }
});
// The recap is COMPUTED from the takeaways, as GymRamp's default: the storyboard shows a
// takeaway only if it is spoken word for word, and a paraphrased recap fails its check.
const recap = 'To recap. ' + (Array.isArray(script.takeaways) ? script.takeaways : [])
  .map((t) => String(t).trim().replace(/([^.!?])$/, '$1.')).join(' ');
const takeawaysNotes = checkText(recap, 'takeaways', sections.length + 1, true);
const seo = script.seo || {};
if (!String(seo.title || '').trim()) flag(blocking, 'SEO_TITLE', 'seo', 'no YouTube title');
else if (String(seo.title).length > 70) flag(advisory, 'SEO_TITLE_LONG', 'seo', seo.title.length + ' characters; it will be shortened to 100 at most');
for (const t of [seo.title, seo.description]) checkText(t, 'seo', null, false);

// ---------------------------------------------------- length and budget ----
const narration = [intro.text, ...sections.map((s) => s.notes), takeawaysNotes.text].map(spoken);
const words = narration.join(' ').split(/\s+/).filter(Boolean).length;
const lo = Math.round(rt.word_target.min * 0.9), hi = Math.round(rt.word_target.max * 1.1);
if (words < lo || words > hi) {
  flag(blocking, 'LENGTH', 'script', words + ' narration words; allowed ' + lo + '-' + hi + ' (target ' + rt.word_target.min + '-' + rt.word_target.max + ')' +
    (words > hi ? '; cut at least ' + (words - rt.word_target.max) + ' words' : ''));
}
// The title page holds while the intro is spoken, and the storyboard refuses any 14 s in which
// nothing changes on screen -- a refusal that comes AFTER the voice is paid for. ~30 words is
// ~12 s of narration.
const introWords = spoken(intro.text).split(/\s+/).filter(Boolean).length;
const introMax = Number(rt.intro_max_words) || 30;
if (introWords > introMax) {
  flag(blocking, 'INTRO_LENGTH', 'intro', introWords + ' words; at most ' + introMax + ' (the title screen holds while it is spoken); cut at least ' + (introWords - introMax) + ' words');
}
// The worker adds one closing line on the sources page (~70 characters).
const narrationChars = narration.join(' ').length + 70;
// The reviser is told a word count, not characters: models count words far better. Aim for 93%
// of the cap at ~7 characters a word (measured on the first live scripts), so one pass lands.
if (narrationChars > Number(rt.max_tts_chars)) {
  const cut = Math.ceil((narrationChars - Number(rt.max_tts_chars) * 0.93) / 7);
  flag(blocking, 'NARRATION_BUDGET', 'script', narrationChars + ' characters, over MAX_TTS_CHARS=' + rt.max_tts_chars + '; cut at least ' + cut + ' words');
}

// A video built on evidence must show it. Without this, a script that cites nothing passes.
const minSources = Math.min(Number(rt.min_relevant_sources) || 3, evidence.length);
if (order.length < minSources) {
  flag(blocking, 'TOO_FEW_SOURCES', 'script', order.length + ' different sources cited; at least ' + minSources +
    ' required. End each sentence that uses the evidence with its marker, e.g. [E02].');
}

const references = order.map((m, i) => {
  const e = byMarker.get(m);
  return { n: i + 1, marker: m, kind: e.kind, citation: e.citation, url: e.url, year: e.year, design: e.design, source_id: e.source_id };
});

return [{
  json: {
    passed: blocking.length === 0,
    blocking,
    advisory,
    references,
    claims,
    words,
    narration_chars: narrationChars,
    script: { title: String(script.title || '').trim(), subtitle: String(script.subtitle || '').trim(), intro_notes: intro.text,
      sections, takeaways, takeaways_notes: takeawaysNotes.text, seo },
  },
  pairedItem: { item: 0 },
}];
