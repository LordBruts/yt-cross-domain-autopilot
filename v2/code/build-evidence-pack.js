// Why Code: merges every search response with the archive items, dedupes, ranks and numbers them into one evidence pack — all-items work no single native node does.
// n8n Code node: "Build Evidence Pack"   (YT · Research Topic)
//
// Studies get E01.. by rank (evidence design, then citations, then year); archive news
// gets N01.. in archive order. Every marker carries a computed citation and URL, so the
// writer can only cite what is here. Abstracts arrive as HTML (<h4>, <xref>); tags and
// xref content are stripped, or a source paper's own reference numbers leak into the
// script as bare "[12]" (repo CLAUDE.md, Europe PMC note). A failed search arrives as an
// item without resultList and is skipped: one failed query must not sink the pack.

const start = $('Start').first().json;
const maxStudies = Number(start.config.runtime.max_studies || 8);
const archive = (start.topic && start.topic.archive_items) || [];

const clean = (s) => String(s || '')
  .replace(/<xref[^>]*>[\s\S]*?<\/xref>/gi, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z]+;/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// "Van Calster B" -> "Van Calster, B."; "Collins GS" -> "Collins, G. S."; a group name stays as is.
const apaName = (a) => {
  const m = a.trim().match(/^(.+?)\s+([A-Z]{1,4})$/);
  return m ? m[1] + ', ' + m[2].split('').join('. ') + '.' : a.trim();
};

const DESIGN = [
  [/meta-analysis|systematic review/i, 'systematic_review', 5],
  [/randomized controlled trial|randomised controlled trial/i, 'rct', 4],
  [/clinical trial|controlled trial/i, 'controlled_trial', 3],
  [/review/i, 'review', 2],
];
const designOf = (r) => {
  const types = [].concat((r.pubTypeList && r.pubTypeList.pubType) || []).join(' | ');
  for (const [re, name, weight] of DESIGN) if (re.test(types)) return { design: name, weight };
  return { design: 'observational', weight: 1 };
};

const seen = new Set();
const studies = [];
for (const it of $input.all()) {
  const results = (it.json.resultList && it.json.resultList.result) || [];
  for (const r of results) {
    const doi = r.doi ? String(r.doi).toLowerCase() : null;
    const pmid = r.pmid ? String(r.pmid) : null;
    const abstract = clean(r.abstractText);
    if (!abstract || !r.title) continue;
    if ((doi && seen.has('doi:' + doi)) || (pmid && seen.has('pmid:' + pmid))) continue;
    if (doi) seen.add('doi:' + doi);
    if (pmid) seen.add('pmid:' + pmid);
    const { design, weight } = designOf(r);
    const year = Number(r.pubYear) || null;
    // APA style ("Lawrence, J., & Sorra, K. (2024). Title. Journal."): the storyboard's
    // study cards parse exactly this shape (boards.py short_citation) and reject the rest.
    const names = String(r.authorString || '').replace(/\.$/, '').split(/,\s*/).filter(Boolean).map(apaName);
    const who = !names.length ? 'Anonymous' : names.length === 1 ? names[0] : names.length === 2 ? names[0] + ', & ' + names[1] : names.slice(0, 3).join(', ') + ', et al.';
    // A full stop inside the journal ("BMJ (Clinical research ed.)") breaks that parse.
    const journal = String((r.journalInfo && r.journalInfo.journal && r.journalInfo.journal.title) || 'Europe PMC').replace(/\./g, '').trim();
    studies.push({
      kind: 'study',
      source_key: doi ? 'doi:' + doi : pmid ? 'pmid:' + pmid : 'epmc:' + r.source + '/' + r.id,
      doi: r.doi || null, pmid, pmcid: r.pmcid || null,
      url: r.doi ? 'https://doi.org/' + r.doi : 'https://europepmc.org/article/' + r.source + '/' + r.id,
      citation: clean(who + ' (' + (year || 'n.d.') + '). ' + String(r.title).replace(/\.\s*$/, '') + '. ' + journal) + '.',
      year, design, open_access: r.isOpenAccess === 'Y',
      summary: abstract.slice(0, 1200),
      _rank: [weight, Number(r.citedByCount) || 0, year || 0],
    });
  }
}
studies.sort((a, b) => b._rank[0] - a._rank[0] || b._rank[1] - a._rank[1] || b._rank[2] - a._rank[2]);

const pad = (n) => String(n).padStart(2, '0');
const evidence = [
  ...studies.slice(0, maxStudies).map((s, i) => { const { _rank, ...rest } = s; return { marker: 'E' + pad(i + 1), ...rest }; }),
  ...archive.map((a, i) => ({
    marker: 'N' + pad(i + 1), kind: 'news', source_key: 'url:' + a.url, doi: null, pmid: null, pmcid: null,
    url: a.url, citation: clean(a.source + ' (' + a.published + '). ' + String(a.title).replace(/\.\s*$/, '') + '. ' + String(a.source).replace(/\./g, '')) + '.',
    year: Number(String(a.published || '').slice(0, 4)) || null, design: 'news', open_access: true,
    summary: clean(a.key_findings).slice(0, 1200),
  })),
];

return [{
  json: {
    evidence,
    counts: { studies: evidence.filter((e) => e.kind === 'study').length, news: evidence.filter((e) => e.kind === 'news').length },
    rows: evidence.map(({ marker, open_access, ...row }) => row),
  },
  pairedItem: { item: 0 },
}];
