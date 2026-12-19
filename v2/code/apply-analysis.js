// Why Code: applies the production policy in code, not in the prompt — the model proposes relevance, code decides.
// n8n Code node: "Apply Analysis"   (YT · Evidence Analysis)
//
// Adapted from GymRamp's apply-analysis.js. A marker the model invents is ignored. A video
// is produced only with at least `min_relevant_sources` relevant items, at least one of them
// a study: news alone can say something happened, not whether it works.

const start = $('Start').first().json;
const min = Number(start.config.runtime.min_relevant_sources || 3);
const evidence = start.evidence || [];
const known = new Map(evidence.map((e) => [e.marker, e]));
const raw = $input.first().json || {};
const a = raw.output && typeof raw.output === 'object' ? raw.output : raw;

const relevant = [];
for (const s of Array.isArray(a.sources) ? a.sources : []) {
  const m = String((s && s.marker) || '').toUpperCase().trim();
  if (known.has(m) && ['high', 'medium'].includes(String(s.relevance)) && !relevant.includes(m)) relevant.push(m);
}
const hasStudy = relevant.some((m) => m.startsWith('E'));
const produce = relevant.length >= min && hasStudy;
const reason = produce
  ? relevant.length + ' relevant sources, ' + relevant.filter((m) => m.startsWith('E')).length + ' of them studies'
  : !hasStudy
    ? 'no relevant study supports this topic (' + relevant.length + ' relevant items, all news)'
    : 'only ' + relevant.length + ' relevant sources; at least ' + min + ' are required';

return [{
  json: {
    ok: true,
    produce,
    reason,
    relevant_markers: relevant,
    angle: String(a.angle || '').trim(),
    rationale: String(a.rationale || '').trim(),
    evidence: evidence.filter((e) => relevant.includes(e.marker)),
  },
  pairedItem: { item: 0 },
}];
