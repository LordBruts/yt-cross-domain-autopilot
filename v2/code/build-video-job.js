// Why Code: maps the gated script onto the worker's VideoJobRequest contract (worker/video_package.py) in one place.
// n8n Code node: "Build Video Job"   (YT · Produce Video)
//
// Everything on screen and in the narration comes from the gate's output verbatim: the
// worker's storyboard rejects text that is not in the approved package. The slug is the
// topic key (kebab, ≤ 60) and the job id is <slug>-v<version>-a<attempt>, which is what
// makes a retried POST idempotent on the worker. `next_attempt` arrives when the QA loop
// or a reviewer's "Regenerate video" sends the version round again.

const start = $('Start').first().json;
const runtime = start.config.runtime;
const g = start.gate;
const s = g.script;
const attempt = Number($input.first().json.next_attempt || start.attempt || 1);
const slug = String(start.topic_key || 'video').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

return [{
  json: {
    attempt,
    body: {
      brand: runtime.brand,
      slug,
      version: Number(start.video_version || 1),
      attempt,
      title: s.title,
      subtitle: s.subtitle || '',
      intro_notes: s.intro_notes || '',
      sections: s.sections.map((x) => ({ title: x.title, bullets: x.bullets, notes: x.notes, refs: (x.refs || []).map(Number) })),
      takeaways: s.takeaways || [],
      takeaways_notes: s.takeaways_notes || '',
      references: (g.references || []).map((r) => ({ n: Number(r.n), citation: r.citation, url: r.url, year: r.year, design: r.design })),
      references_notes: 'Every source behind this video is listed here and in the description.',
      tts_provider: runtime.tts_provider,
      transcribe: runtime.transcribe !== false,
    },
  },
  pairedItem: { item: 0 },
}];
