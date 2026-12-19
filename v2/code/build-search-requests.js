// Why Code: fans the planner's queries into one Europe PMC request each, with a clamped year filter and dedupe; several items out of one.
// n8n Code node: "Build Search Requests"   (YT · Research Topic)
//
// Adapted from GymRamp's node of the same name, Europe PMC only (trial registrations are
// rarely the story here). resultType=core returns abstract, DOI, PMID, PMCID, publication
// types and the open-access flag in ONE call. The search always runs; the model only
// words it, so it never decides whether evidence exists.

const runtime = $('Start').first().json.config.runtime;
const planned = $input.first().json || {};
const plan = planned.output && typeof planned.output === 'object' ? planned.output : planned;

const thisYear = new Date().getFullYear();
let floor = Number(plan.year_floor);
if (!(floor >= thisYear - 15 && floor <= thisYear)) floor = thisYear - 10;

const seen = new Set();
const out = [];
for (const q of Array.isArray(plan.queries) ? plan.queries : []) {
  const text = String((q && q.query) || q || '').replace(/\s+/g, ' ').trim();
  const key = text.toLowerCase();
  if (!text || seen.has(key)) continue;
  seen.add(key);
  const query = '(' + text + ') AND PUB_YEAR:[' + floor + ' TO ' + thisYear + '] AND (SRC:MED OR SRC:PMC)';
  out.push({
    json: {
      query: text,
      url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=' + encodeURIComponent(query) +
        '&resultType=core&format=json&sort=CITED%20desc&pageSize=' + Number(runtime.europe_pmc_page_size || 25),
    },
    pairedItem: { item: 0 },
  });
  if (out.length === 4) break;
}
if (!out.length) throw new Error('the search planner returned no usable queries');
return out;
