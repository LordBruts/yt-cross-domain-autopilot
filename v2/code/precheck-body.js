// Why Code: maps a gated script onto the worker's VideoJobRequest contract for the free storyboard pre-check.
// n8n Code node: "Precheck Body" and "Precheck Body · Pacing"   (YT · Build Script)
//
// The same package "Build Video Job" sends, so the pre-check judges exactly what would be
// rendered; test-code.js asserts the two bodies agree field by field. Nothing is voiced or
// rendered: POST /video/jobs/precheck only runs the storyboard on estimated timings.

const runtime = $('Start').first(0).json.config.runtime;
const g = $input.first().json;
const s = g.script;

return [{
  json: {
    body: {
      brand: runtime.brand,
      slug: 'precheck',
      version: 1,
      attempt: 1,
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
