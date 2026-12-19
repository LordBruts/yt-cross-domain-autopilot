// Why Code: maps the model's archive references onto real archive rows and applies the repeat and intersection rules; no native node joins by index.
// n8n Code node: "Normalize Topic"   (YT · Pick Topic)
//
// The model may only point at archive rows by number; the rows themselves come from
// Postgres, so a title or URL the model "remembers" cannot enter the pipeline. A topic
// used in the last 12 weeks, or one whose sources are all AI or all radiography, is
// returned as ok:false — the main workflow sends "no video this week" instead.
// Basic LLM Chain + parser output is read both unwrapped and under `output` (repo CLAUDE.md).

const raw = $input.first().json || {};
const t = raw.output && typeof raw.output === 'object' ? raw.output : raw;
const facts = $('Postgres · Content Memory').first().json.facts || [];
const recent = new Set(($('Postgres · Recent Topics').first().json.recent || []).map(String));

const kebab = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const topicKey = kebab(t.topic_key || t.title_hint);

const refs = [...new Set((Array.isArray(t.archive_refs) ? t.archive_refs : []).map(Number))]
  .filter((n) => Number.isInteger(n) && n >= 1 && n <= facts.length);
const archive_items = refs.map((n) => {
  const f = facts[n - 1];
  return { n, title: f.title, source: f.source, url: f.url, category: f.category, published: f.published,
    key_findings: f.key_findings, takeaway: f.takeaway };
});

let reason = null;
if (!topicKey) reason = 'the model returned no topic';
else if (recent.has(topicKey)) reason = 'topic "' + topicKey + '" was already used in the last 12 weeks';
else if (!archive_items.some((a) => a.category === 'ai') || !archive_items.some((a) => a.category === 'radiography')) {
  reason = 'the chosen archive items do not cover both AI and radiography';
}

return [{
  json: {
    ok: !reason,
    reason,
    topic_key: topicKey,
    title_hint: String(t.title_hint || '').trim(),
    angle: String(t.angle || '').trim(),
    ai_side: String(t.ai_side || '').trim(),
    radiography_side: String(t.radiography_side || '').trim(),
    search_terms: (Array.isArray(t.search_terms) ? t.search_terms : []).map(String).slice(0, 8),
    archive_items,
  },
  pairedItem: { item: 0 },
}];
