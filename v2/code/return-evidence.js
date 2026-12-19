// Why Code: joins the database ids returned by the upsert back onto the evidence pack the Postgres node replaced.
// n8n Code node: "Return Evidence"   (YT · Research Topic)
//
// The Postgres node REPLACES the item with its result (repo CLAUDE.md), so the pack is
// read from the named node, not $input; $input holds only { new_count, ids }.

const pack = $('Build Evidence Pack').first().json;
const r = $input.first().json || {};
const ids = r.ids && typeof r.ids === 'object' ? r.ids : {};
const evidence = pack.evidence.map((e) => ({ ...e, source_id: ids[e.source_key] != null ? Number(ids[e.source_key]) : null }));
return [{ json: { ok: true, evidence, counts: pack.counts, new_count: Number(r.new_count || 0) }, pairedItem: { item: 0 } }];
