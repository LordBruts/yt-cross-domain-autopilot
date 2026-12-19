#!/usr/bin/env node
/**
 * Generates the YT Autopilot v2 workflows.   Edit THIS, not the JSON.
 *
 *   node v2/scripts/build-workflows.js
 *
 * Writes one <key>.workflow.json per workflow into v2/. Code-node bodies come from
 * code/*.js and system prompts from prompts/*.txt. Patterned on GymRamp's generator
 * (workflows/gymramp-course-factory-hyperframe/scripts/build-workflows.js), whose node
 * typeVersions were read off this same n8n 2.32.6 instance:
 *   postgres 2.7, gmail 2.2, executeWorkflow 1.3, executeWorkflowTrigger 1.1, wait 1.1,
 *   code 2, scheduleTrigger 1.3, httpRequest 4.4, if 2.3, switch 3.4, set 3.5,
 *   chainLlm 1.9, lmChatOpenRouter 1, outputParserStructured 1.3, youTube 1.
 *
 * No credentials blocks are emitted; scripts/deploy.js attaches them by node type.
 * Sub-workflow ids are placeholders (__WF_*__) that deploy.js substitutes.
 *
 * Build guards (guard() throws, and nothing is written, when any fails):
 *   - a credentials block in an export;
 *   - a cross-node `).item.json` reference (item counts change throughout; use .first());
 *   - retryOnFail on `Video · Start Job` (a retried POST could pay for narration twice);
 *   - a Code node whose code does not start with `// Why Code:`;
 *   - a connection naming a node that does not exist;
 *   - privacy other than "private", or an empty TTS attribution line (ElevenLabs free tier:
 *     no commercial rights, credit required — README "Licensing").
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'autopilot.config.json'), 'utf8'));
const RUNTIME = CONFIG.runtime;
const MODELS = CONFIG.models;

const readCode = (f) => fs.readFileSync(path.join(ROOT, 'code', f), 'utf8');
const uuid = (seed) => {
  const h = crypto.createHash('sha1').update('yt-v2:' + seed).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), '5' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-');
};

function prompt(name, vars = {}) {
  let text = fs.readFileSync(path.join(ROOT, 'prompts', name + '.txt'), 'utf8').trim();
  for (const [k, v] of Object.entries(vars)) text = text.split('$$' + k + '$$').join(String(v));
  const left = text.match(/\$\$[A-Z_]+\$\$/g);
  if (left) throw new Error('prompt ' + name + ': unsubstituted ' + left.join(', '));
  // n8n evaluates {{ }} first; any brace left would be read by LangChain as a template variable.
  if (/[{}]/.test(text.replace(/{{[^}]*}}/g, ''))) throw new Error('prompt ' + name + ' contains { or }');
  return text;
}

// ================================================================ builder ===
function workflow(name, description) {
  const wf = { name, nodes: [], connections: {}, settings: { executionOrder: 'v1' }, _description: description };
  const add = (node) => {
    if (wf.nodes.some((n) => n.name === node.name)) throw new Error(name + ': duplicate node ' + node.name);
    node.id = uuid(name + '/' + node.name);
    wf.nodes.push(node);
    return node.name;
  };
  const link = (from, to, fromIndex = 0, type = 'main', toIndex = 0) => {
    const c = (wf.connections[from] = wf.connections[from] || {});
    c[type] = c[type] || [];
    while (c[type].length <= fromIndex) c[type].push([]);
    c[type][fromIndex].push({ node: to, type, index: toIndex });
  };
  return { wf, add, link };
}

const P = (x, y) => [x * 240, y * 200];

const code = (name, pos, file, extra = {}) => ({
  name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos,
  parameters: { jsCode: file.endsWith('.js') ? readCode(file) : file }, ...extra,
});

const startTrigger = (pos) => ({
  name: 'Start', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: pos,
  // passthrough: a declared input schema silently drops any field not on it (GymRamp note).
  parameters: { inputSource: 'passthrough' },
});

// One expression resolving to an ARRAY: each element becomes one $n (repo CLAUDE.md:
// a plain string is split on commas and shreds free text). `?? null` keeps positions.
const pg = (name, pos, query, params, extra = {}) => ({
  name, type: 'n8n-nodes-base.postgres', typeVersion: 2.7, position: pos,
  parameters: {
    operation: 'executeQuery',
    query: Array.isArray(query) ? query.join('\n') : query,
    options: params ? { queryReplacement: '={{ [' + params.map((p) => '(' + p + ') ?? null').join(', ') + '] }}' } : {},
  },
  retryOnFail: true, maxTries: 2, waitBetweenTries: 3000,
  ...extra,
});

const http = (name, pos, parameters, extra = {}) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: pos,
  parameters, retryOnFail: true, maxTries: 3, waitBetweenTries: 3000, ...extra,
});

const setRaw = (name, pos, obj) => ({
  name, type: 'n8n-nodes-base.set', typeVersion: 3.5, position: pos,
  parameters: { mode: 'raw', jsonOutput: JSON.stringify(obj, null, 2), options: {} },
});

const ifTrue = (name, pos, leftExpr) => ({
  name, type: 'n8n-nodes-base.if', typeVersion: 2.3, position: pos,
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 },
      combinator: 'and',
      conditions: [{ id: 'c0', leftValue: leftExpr, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
    },
    looseTypeValidation: true,
    options: {},
  },
});

// fallbackOutput 'extra': unmatched items land on a real port at index rules.length
// instead of 'none', which drops them silently (repo CLAUDE.md).
const switchEq = (name, pos, rules) => ({
  name, type: 'n8n-nodes-base.switch', typeVersion: 3.4, position: pos,
  parameters: {
    mode: 'rules',
    rules: {
      values: rules.map((r) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 },
          combinator: 'and',
          conditions: [{ id: r.key, leftValue: r.left, rightValue: r.right, operator: { type: 'string', operation: 'equals' } }],
        },
        renameOutput: true,
        outputKey: r.key,
      })),
    },
    looseTypeValidation: true,
    options: { fallbackOutput: 'extra' },
  },
});

const execWf = (name, pos, placeholder, inputs, extra = {}) => ({
  name, type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.3, position: pos,
  parameters: {
    workflowId: { __rl: true, mode: 'id', value: placeholder },
    workflowInputs: {
      mappingMode: 'defineBelow', value: inputs,
      matchingColumns: [], schema: [], attemptToConvertTypes: false, convertFieldsToString: false,
    },
    mode: 'once',
    options: { waitForSubWorkflow: true },
  },
  ...extra,
});

// Notifications are HTML from a Code node that outputs { subject, html }. A failed
// notification must not fail the run it reports on: continueRegularOutput by default.
const gmailSend = (name, pos, extra = { onError: 'continueRegularOutput' }) => ({
  name, type: 'n8n-nodes-base.gmail', typeVersion: 2.2, position: pos,
  parameters: {
    sendTo: RUNTIME.notify_email, subject: '={{ $json.subject }}', emailType: 'html', message: '={{ $json.html }}',
    options: { appendAttribution: false, senderName: 'YT Autopilot' },
  },
  retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, ...extra,
});

const emailWriter = (name, pos, kind) =>
  code(name, pos, readCode('email-kit.js') + '\n' + readCode('compose-email.js').replace("'__KIND__'", "'" + kind + "'"));

const stopError = (name, pos, message) => ({
  name, type: 'n8n-nodes-base.stopAndError', typeVersion: 1, position: pos, parameters: { errorMessage: message },
});

// LLM chain + OpenRouter model + structured parser with autoFix. autoFix makes the
// parser's ai_languageModel input REQUIRED, so the fixer model is wired to the PARSER
// (repo CLAUDE.md: otherwise "A Model sub-node must be connected").
function llmChain(b, name, pos, { system, text, model, schema, temperature = 0.2 }) {
  b.add({
    name, type: '@n8n/n8n-nodes-langchain.chainLlm', typeVersion: 1.9, position: pos,
    parameters: {
      promptType: 'define', text, hasOutputParser: true,
      messages: { messageValues: [{ message: system }] }, batching: {},
    },
    retryOnFail: true, maxTries: 2, waitBetweenTries: 5000, onError: 'continueErrorOutput',
  });
  const m = b.add({
    name: name + ' · Model', type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter', typeVersion: 1,
    position: [pos[0] - 80, pos[1] + 220],
    parameters: { model, options: { temperature, timeout: 240000, maxRetries: 2 } },
  });
  const p = b.add({
    name: name + ' · Schema', type: '@n8n/n8n-nodes-langchain.outputParserStructured', typeVersion: 1.3,
    position: [pos[0] + 120, pos[1] + 220],
    parameters: { schemaType: 'manual', autoFix: true, inputSchema: JSON.stringify(schema, null, 2) },
  });
  const f = b.add({
    name: name + ' · Fixer', type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter', typeVersion: 1,
    position: [pos[0] + 120, pos[1] + 420],
    parameters: { model: MODELS.fixer, options: { temperature: 0 } },
  });
  b.link(m, name, 0, 'ai_languageModel');
  b.link(p, name, 0, 'ai_outputParser');
  b.link(f, p, 0, 'ai_languageModel');
  return name;
}

// A sub-workflow's error outputs all land here: the caller sees { ok:false, error } and
// routes it to its own failure path instead of the run dying silently mid-graph.
function failReturn(b, pos, label) {
  return b.add(code('Return Failure', pos,
    '// Why Code: one place that turns any upstream error item into the sub-workflow\'s failure contract.\n' +
    "const e = $input.first().json.error || {};\n" +
    "return [{ json: { ok: false, stage: '" + label + "', error: String(e.message || e.description || e || 'unknown error').slice(0, 1500) }, pairedItem: { item: 0 } }];\n"));
}

// ================================================================ schemas ===
const str = { type: 'string' };
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });

// LangChain reads { and } in a prompt as template variables; strip them from interpolated data.
const NB = ".replace(/[{}]/g, '')";
const START = "$('Start').first().json";

// ========================================================= 1. pick topic ===
function buildTopic() {
  const b = workflow('YT · Pick Topic',
    'Sub-workflow. Reads the Radiography engine archive (content_engine, 8 AI + 8 radiography, ≤3 per outlet) and ' +
    'the topics used in the last 12 weeks, and has a model pick one AI × radiography topic by archive number. ' +
    'IN: config. OUT: { ok, reason, topic_key, title_hint, angle, ai_side, radiography_side, search_terms[], archive_items[] }.');
  b.add(startTrigger(P(0, 0)));
  b.add(pg('Postgres · Content Memory', P(1, 0), fs.readFileSync(path.join(ROOT, 'sql', 'content-memory.sql'), 'utf8').trim(), null,
    { onError: 'continueErrorOutput' }));
  b.add(pg('Postgres · Recent Topics', P(2, 0),
    "SELECT COALESCE(json_agg(topic_key), '[]'::json) AS recent FROM videos WHERE created_at > now() - make_interval(weeks => $1::int);",
    [START + '.config.runtime.repeat_weeks'], { onError: 'continueErrorOutput' }));
  llmChain(b, 'Pick Topic', P(3, 0), {
    system: '=' + prompt('topic', { AUDIENCE: RUNTIME.audience }),
    model: MODELS.topic, temperature: 0.4,
    text: "=Recently used topic keys: {{ ($json.recent || []).join(', ') || 'none' }}\n\nArchive items:\n" +
      "{{ $('Postgres · Content Memory').first().json.facts.map((f, i) => (i + 1) + '. [' + f.category + '] ' + f.title + ' — ' + f.source + ', ' + f.published + ': ' + (f.key_findings || '') + ' ' + (f.takeaway || '')).join('\\n')" + NB + " }}",
    schema: obj({
      topic_key: str, title_hint: str, angle: str, ai_side: str, radiography_side: str,
      search_terms: arr(str, { minItems: 2, maxItems: 6 }), archive_refs: arr({ type: 'integer' }, { minItems: 2, maxItems: 5 }),
    }),
  });
  b.add(code('Normalize Topic', P(4, 0), 'normalize-topic.js'));
  failReturn(b, P(4, 1), 'topic');
  b.link('Start', 'Postgres · Content Memory');
  b.link('Postgres · Content Memory', 'Postgres · Recent Topics');
  b.link('Postgres · Content Memory', 'Return Failure', 1);
  b.link('Postgres · Recent Topics', 'Pick Topic');
  b.link('Postgres · Recent Topics', 'Return Failure', 1);
  b.link('Pick Topic', 'Normalize Topic');
  b.link('Pick Topic', 'Return Failure', 1);
  return b.wf;
}

// ============================================================ 2. research ===
function buildResearch() {
  const b = workflow('YT · Research Topic',
    'Sub-workflow. Plans 2-4 Europe PMC queries, searches (resultType=core), ranks and numbers studies E01.. and the ' +
    'topic\'s archive items N01.., upserts every source (dedupe by DOI/PMID). IN: config, topic. OUT: { ok, evidence[], counts, new_count }.');
  b.add(startTrigger(P(0, 0)));
  llmChain(b, 'Plan Searches', P(1, 0), {
    system: '=' + prompt('planner', { YEAR_FLOOR: new Date().getFullYear() - 10 }),
    model: MODELS.planner,
    text: "=Topic: {{ " + START + ".topic.title_hint" + NB + " }}\nAngle: {{ " + START + ".topic.angle" + NB + " }}\n" +
      "Suggested terms: {{ " + START + ".topic.search_terms.join(', ')" + NB + " }}",
    schema: obj({ queries: arr(obj({ query: str }), { minItems: 1, maxItems: 4 }), year_floor: { type: 'integer' } }),
  });
  b.add(code('Build Search Requests', P(2, 0), 'build-search-requests.js', { onError: 'continueErrorOutput' }));
  // continueRegularOutput: one failed query must not sink the pack; the pack skips error items.
  b.add(http('Europe PMC · Search', P(3, 0), { url: '={{ $json.url }}', options: { timeout: 60000 } }, { onError: 'continueRegularOutput' }));
  b.add(code('Build Evidence Pack', P(4, 0), 'build-evidence-pack.js'));
  b.add(pg('Upsert Sources', P(5, 0), [
    'WITH input AS (SELECT * FROM json_to_recordset($1::json) AS x(source_key text, kind text, doi text, pmid text, pmcid text,',
    '                 url text, citation text, year int, design text, summary text)),',
    "ins AS (INSERT INTO sources (source_key, kind, doi, pmid, pmcid, url, citation, year, design, payload)",
    "        SELECT source_key, kind, doi, pmid, pmcid, url, citation, year, design, jsonb_build_object('summary', summary) FROM input",
    '        ON CONFLICT DO NOTHING RETURNING id, source_key),',
    // CTEs share one snapshot: the join cannot see rows ins just inserted, so new rows take
    // their ids from ins's RETURNING and only rows stored earlier come from the join.
    'ids AS (SELECT DISTINCT ON (source_key) source_key, id FROM (',
    '          SELECT source_key, id FROM ins',
    '          UNION ALL',
    '          SELECT i.source_key, s.id FROM input i JOIN sources s',
    '          ON s.source_key = i.source_key OR (i.doi IS NOT NULL AND lower(s.doi) = lower(i.doi)) OR (i.pmid IS NOT NULL AND s.pmid = i.pmid)',
    '        ) m ORDER BY source_key, id)',
    "SELECT (SELECT count(*) FROM ins) AS new_count, COALESCE((SELECT json_object_agg(source_key, id) FROM ids), '{}'::json) AS ids;",
  ], ['JSON.stringify($json.rows)'], { onError: 'continueErrorOutput' }));
  b.add(code('Return Evidence', P(6, 0), 'return-evidence.js'));
  failReturn(b, P(4, 1), 'research');
  b.link('Start', 'Plan Searches');
  b.link('Plan Searches', 'Build Search Requests');
  b.link('Plan Searches', 'Return Failure', 1);
  b.link('Build Search Requests', 'Europe PMC · Search');
  b.link('Build Search Requests', 'Return Failure', 1);
  b.link('Europe PMC · Search', 'Build Evidence Pack');
  b.link('Build Evidence Pack', 'Upsert Sources');
  b.link('Upsert Sources', 'Return Evidence');
  b.link('Upsert Sources', 'Return Failure', 1);
  return b.wf;
}

// ============================================================ 3. analysis ===
const evidenceText = (expr) => "{{ " + expr + ".map((e) => e.marker + ' [' + e.kind + ', ' + e.design + ', ' + e.year + '] ' + e.citation + ' — ' + e.summary).join('\\n\\n')" + NB + " }}";

function buildAnalysis() {
  const b = workflow('YT · Evidence Analysis',
    'Sub-workflow. A model grades each evidence item\'s relevance; code applies the policy (≥ min_relevant_sources, ' +
    'at least one study). IN: config, topic, evidence. OUT: { ok, produce, reason, relevant_markers[], angle, rationale, evidence[] }.');
  b.add(startTrigger(P(0, 0)));
  llmChain(b, 'Analyse Evidence', P(1, 0), {
    system: '=' + prompt('analyst'),
    model: MODELS.analyst,
    text: "=Topic: {{ " + START + ".topic.title_hint" + NB + " }}\nAngle proposed: {{ " + START + ".topic.angle" + NB + " }}\n\nEvidence pack:\n" + evidenceText(START + '.evidence'),
    schema: obj({ sources: arr(obj({ marker: str, relevance: { type: 'string', enum: ['high', 'medium', 'low'] } })), angle: str, rationale: str }),
  });
  b.add(code('Apply Analysis', P(2, 0), 'apply-analysis.js'));
  failReturn(b, P(2, 1), 'analysis');
  b.link('Start', 'Analyse Evidence');
  b.link('Analyse Evidence', 'Apply Analysis');
  b.link('Analyse Evidence', 'Return Failure', 1);
  return b.wf;
}

// ============================================================== 4. script ===
const SCRIPT_SCHEMA = obj({
  title: str, subtitle: str, intro_notes: str,
  sections: arr(obj({ title: str, bullets: arr(str, { minItems: 2, maxItems: 4 }), notes: str }), { minItems: RUNTIME.sections.min, maxItems: RUNTIME.sections.max }),
  takeaways: arr(str, { minItems: 2, maxItems: 4 }),
  seo: obj({ title: str, description: str, tags: arr(str, { maxItems: 10 }) }),
});
// Both rewrite steps carry the writer's full rules: a reviser told only "keep the structure"
// rewrote a fine 21-word intro into 47 words with figures (live run 2026-10-30).
const reviserSystem = () => {
  const w = prompt('writer', scriptVars);
  return prompt('reviser', scriptVars) + '\n\n' + w.slice(w.indexOf('Audience:'));
};
const scriptVars = { AUDIENCE: RUNTIME.audience, SECTIONS_MIN: RUNTIME.sections.min, SECTIONS_MAX: RUNTIME.sections.max,
  MIN_WORDS: RUNTIME.word_target.min, MAX_WORDS: RUNTIME.word_target.max, MIN_SOURCES: RUNTIME.min_relevant_sources, INTRO_MAX_WORDS: RUNTIME.intro_max_words };
const asText = (expr) => "{{ ((s) => 'Title: ' + s.title + '\\nIntro: ' + s.intro_notes + '\\n\\n' + (s.sections || []).map((x, i) => 'Section ' + (i + 1) + ': ' + x.title + '\\nBullets: ' + (x.bullets || []).join(' | ') + '\\nNarration: ' + x.notes).join('\\n\\n') + '\\n\\nTakeaways: ' + (s.takeaways || []).join(' | '))(" + expr + ")" + NB + " }}";

function buildScript() {
  const b = workflow('YT · Build Script',
    'Sub-workflow. Writer (sections + SEO) → Claim Gate (zero LLM calls) → one automatic revision if blocked → judge from ' +
    'another vendor; its "fix" findings get one editor rewrite, gated and judged again (the judge never blocks) → free storyboard pre-check on the worker, one pacing rewrite if it fails. IN: config, topic, evidence (relevant only), analysis. OUT: gate result { ok, passed, ' +
    'blocking[], advisory[], references[], claims[], script, words, narration_chars, revised }.');
  b.add(startTrigger(P(0, 0)));
  const brief = "=Topic: {{ " + START + ".topic.title_hint" + NB + " }}\nAngle: {{ " + START + ".analysis.angle" + NB + " }}\n\nEvidence pack (cite only these markers):\n" + evidenceText(START + '.evidence');
  llmChain(b, 'Write Script', P(1, 0), { system: '=' + prompt('writer', scriptVars), model: MODELS.writer, temperature: 0.6, text: brief, schema: SCRIPT_SCHEMA });
  b.add(code('Claim Gate', P(2, 0), 'claim-gate.js'));
  b.add(ifTrue('Gate Passed?', P(3, 0), '={{ $json.passed }}'));
  llmChain(b, 'Revise Script', P(3, 1.6), {
    system: '=' + reviserSystem(), model: MODELS.writer, temperature: 0.3, schema: SCRIPT_SCHEMA,
    text: "=Problems to fix:\n{{ $('Claim Gate').first().json.blocking.map((x) => '- ' + x.code + ' (' + x.where + '): ' + x.detail).join('\\n')" + NB + " }}\n\nPrevious script:\n" +
      asText("(($('Write Script').first().json.output) || $('Write Script').first().json)") + "\n\n" + brief.slice(1),
  });
  b.add(code('Claim Gate · Retry', P(4, 1.6), 'claim-gate.js'));
  b.add(ifTrue('Retry Passed?', P(5, 1.6), '={{ $json.passed }}'));
  // The judge (another vendor) reviews the gated script. Findings it marks "fix" -- wrong, unsafe
  // or misleading -- get ONE editor rewrite, which must pass the claim gate again and is judged
  // once more. The judge never blocks: whatever remains goes to the reviewer.
  const judge = (name, pos) => llmChain(b, name, pos, {
    system: '=' + prompt('judge'), model: MODELS.judge, temperature: 0,
    text: "=Script:\n" + asText('$json.script') + "\n\nSources:\n{{ $json.references.map((r) => r.n + '. ' + r.citation).join('\\n')" + NB + " }}",
    schema: obj({ findings: arr(obj({ quote: str, why: str, severity: { type: 'string', enum: ['fix', 'note'] } }), { maxItems: 10 }) }),
  });
  const FIXES = "(($('Judge Script').first().json.output || $('Judge Script').first().json).findings || []).filter((f) => f.severity === 'fix')";
  judge('Judge Script', P(6, 0));
  b.add(ifTrue('Editor Fix Needed?', P(7, 0), '={{ ' + FIXES + '.length > 0 }}'));
  llmChain(b, 'Revise · Editor', P(8, 1.6), {
    system: '=' + reviserSystem(), model: MODELS.writer, temperature: 0.3, schema: SCRIPT_SCHEMA,
    text: "=An editor found these statements wrong, unsafe or misleading. Correct each one and keep everything else.\nProblems to fix:\n{{ " + FIXES +
      ".map((f) => '- EDITOR: \"' + f.quote + '\" -- ' + f.why).join('\\n')" + NB + " }}\n\nPrevious script:\n" +
      asText("((r) => r.output || r)(($('Revise Script').isExecuted ? $('Revise Script') : $('Write Script')).first().json)") + "\n\n" + brief.slice(1),
  });
  b.add(code('Claim Gate · Editor', P(9, 1.6), 'claim-gate.js'));
  b.add(ifTrue('Editor Passed?', P(10, 1.6), '={{ $json.passed }}'));
  judge('Judge · Recheck', P(11, 1.6));
  b.add(code('Finalize Script', P(12, 0), 'finalize-script.js'));
  // Storyboard pacing, checked for free before any voice is paid for (live test 2): the worker
  // runs its storyboard on estimated timings; problems get ONE rewrite, gated and checked again.
  const precheck = (name, pos) => b.add(http(name, pos, {
    method: 'POST', url: '=' + "{{ " + START + ".config.runtime.worker_url }}/video/jobs/precheck",
    sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.body) }}', options: { timeout: 120000 },
  }, { onError: 'continueErrorOutput' }));
  const RAW_PASSED = "((r) => r.output || r)(($('Claim Gate · Editor').isExecuted && $('Claim Gate · Editor').first(0).json.passed ? $('Revise · Editor') : " +
    "($('Revise Script').isExecuted ? $('Revise Script') : $('Write Script'))).first(0).json)";
  b.add(ifTrue('Pacing Check?', P(13, 0), '={{ $json.passed }}'));
  b.add(code('Precheck Body', P(14, 0), 'precheck-body.js'));
  precheck('Storyboard Precheck', P(15, 0));
  b.add(ifTrue('Pacing OK?', P(16, 0), '={{ $json.ok }}'));
  llmChain(b, 'Revise · Pacing', P(16, 1.6), {
    system: '=' + reviserSystem(), model: MODELS.writer, temperature: 0.3, schema: SCRIPT_SCHEMA,
    text: "=The video storyboard found these problems: parts where nothing new would appear on screen, or that would show plain text only. Fix each one in the part it names, using the sentence forms in your rules, and copy everything else word for word.\nProblems to fix:\n{{ $('Storyboard Precheck').first(0).json.problems.map((p) => '- STORYBOARD_PACING: ' + p).join('\\n')" + NB + " }}\n\nPrevious script:\n" +
      asText(RAW_PASSED) + "\n\n" + brief.slice(1),
  });
  b.add(code('Claim Gate · Pacing', P(17, 1.6), 'claim-gate.js'));
  b.add(ifTrue('Pacing Gate Passed?', P(18, 1.6), '={{ $json.passed }}'));
  b.add(code('Precheck Body · Pacing', P(19, 1.6), 'precheck-body.js'));
  precheck('Storyboard Precheck · Pacing', P(20, 1.6));
  b.add(code('Return Script', P(21, 0), 'return-script.js'));
  failReturn(b, P(2, 3), 'script');
  b.link('Start', 'Write Script');
  b.link('Write Script', 'Claim Gate');
  b.link('Write Script', 'Return Failure', 1);
  b.link('Claim Gate', 'Gate Passed?');
  b.link('Gate Passed?', 'Judge Script', 0);
  b.link('Gate Passed?', 'Revise Script', 1);
  b.link('Revise Script', 'Claim Gate · Retry');
  b.link('Revise Script', 'Return Failure', 1);
  b.link('Claim Gate · Retry', 'Retry Passed?');
  b.link('Retry Passed?', 'Judge Script', 0);
  b.link('Retry Passed?', 'Finalize Script', 1);
  b.link('Judge Script', 'Editor Fix Needed?');
  b.link('Judge Script', 'Finalize Script', 1); // a failed judge is advisory-only: carry on without it
  b.link('Editor Fix Needed?', 'Revise · Editor', 0);
  b.link('Editor Fix Needed?', 'Finalize Script', 1);
  b.link('Revise · Editor', 'Claim Gate · Editor');
  b.link('Revise · Editor', 'Finalize Script', 1); // a failed rewrite keeps the version that passed
  b.link('Claim Gate · Editor', 'Editor Passed?');
  b.link('Editor Passed?', 'Judge · Recheck', 0);
  b.link('Editor Passed?', 'Finalize Script', 1);
  b.link('Judge · Recheck', 'Finalize Script');
  b.link('Judge · Recheck', 'Finalize Script', 1);
  b.link('Finalize Script', 'Pacing Check?');
  b.link('Pacing Check?', 'Precheck Body', 0);
  b.link('Pacing Check?', 'Return Script', 1);
  b.link('Precheck Body', 'Storyboard Precheck');
  b.link('Storyboard Precheck', 'Pacing OK?');
  b.link('Storyboard Precheck', 'Return Script', 1); // unreachable worker: pass on, the worker re-checks before voicing
  b.link('Pacing OK?', 'Return Script', 0);
  b.link('Pacing OK?', 'Revise · Pacing', 1);
  b.link('Revise · Pacing', 'Claim Gate · Pacing');
  b.link('Revise · Pacing', 'Return Script', 1);
  b.link('Claim Gate · Pacing', 'Pacing Gate Passed?');
  b.link('Pacing Gate Passed?', 'Precheck Body · Pacing', 0);
  b.link('Pacing Gate Passed?', 'Return Script', 1);
  b.link('Precheck Body · Pacing', 'Storyboard Precheck · Pacing');
  b.link('Storyboard Precheck · Pacing', 'Return Script');
  b.link('Storyboard Precheck · Pacing', 'Return Script', 1);
  return b.wf;
}

// =============================================================== 5. video ===
function buildVideo() {
  const b = workflow('YT · Produce Video',
    'Sub-workflow. POST /video/jobs on the shared HyperFrame worker (8101, radiography brand), poll every 20 s, retry ' +
    'a QA failure up to max_attempts. IN: config, gate, version_id, video_version, topic_key, attempt. ' +
    'OUT: { ok, status: done|qa_failed|failed, job_id, attempt, qa_result, tts_provider, tts_fallback_reason, transcript_source, render_seconds, error, files{} }.');
  b.add(startTrigger(P(0, 0)));
  b.add(code('Build Video Job', P(1, 0), 'build-video-job.js'));
  // No retryOnFail (guarded): a retried POST whose first attempt reached the worker would
  // queue a second job. The worker is idempotent per slug/version/attempt anyway.
  b.add({ name: 'Video · Start Job', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: P(2, 0), onError: 'continueErrorOutput',
    parameters: { method: 'POST', url: '=' + "{{ " + START + ".config.runtime.worker_url }}/video/jobs", sendBody: true, specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json.body) }}', options: { timeout: 60000 } } });
  b.add({ name: 'Wait 20s', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: P(3, 0), webhookId: uuid('video-poll-wait'),
    parameters: { resume: 'timeInterval', amount: RUNTIME.poll_seconds, unit: 'seconds' } });
  b.add(http('Video · Check Job', P(4, 0), {
    url: '=' + "{{ " + START + ".config.runtime.worker_url }}/video/jobs/{{ $('Video · Start Job').last().json.job_id }}", options: { timeout: 30000 },
  }, { onError: 'continueErrorOutput' }));
  b.add(switchEq('Job Status', P(5, 0), ['done', 'qa_failed', 'failed', 'running'].map((s) => ({
    key: s, left: "={{ ['queued', 'running'].includes($json.status) ? 'running' : $json.status }}", right: s,
  }))));
  b.add(ifTrue('Retry Attempt?', P(6, -1), '={{ $json.attempt < ' + START + '.config.runtime.max_attempts }}'));
  b.add({ name: 'Next Attempt', type: 'n8n-nodes-base.set', typeVersion: 3.5, position: P(7, -1),
    parameters: { mode: 'manual', assignments: { assignments: [{ id: 'a0', name: 'next_attempt', value: '={{ $json.attempt + 1 }}', type: 'number' }] }, includeOtherFields: false, options: {} } });
  b.add(ifTrue('Poll Limit?', P(6, 1), '={{ $runIndex < ' + START + '.config.runtime.max_polls }}'));
  b.add({ name: 'Mark Poll Timeout', type: 'n8n-nodes-base.set', typeVersion: 3.5, position: P(7, 1.5),
    parameters: { mode: 'manual', assignments: { assignments: [{ id: 'p0', name: 'poll_timeout', value: true, type: 'boolean' }] }, includeOtherFields: true, options: {} } });
  b.add(code('Return Video', P(8, 0), 'return-video.js'));
  b.link('Start', 'Build Video Job');
  b.link('Build Video Job', 'Video · Start Job');
  b.link('Video · Start Job', 'Wait 20s');
  b.link('Video · Start Job', 'Return Video', 1);
  b.link('Wait 20s', 'Video · Check Job');
  b.link('Video · Check Job', 'Job Status');
  b.link('Video · Check Job', 'Return Video', 1);
  b.link('Job Status', 'Return Video', 0);
  b.link('Job Status', 'Retry Attempt?', 1);
  b.link('Job Status', 'Return Video', 2);
  b.link('Job Status', 'Poll Limit?', 3);
  b.link('Job Status', 'Return Video', 4);
  b.link('Retry Attempt?', 'Next Attempt', 0);
  b.link('Retry Attempt?', 'Return Video', 1);
  b.link('Next Attempt', 'Build Video Job');
  b.link('Poll Limit?', 'Wait 20s', 0);
  b.link('Poll Limit?', 'Mark Poll Timeout', 1);
  b.link('Mark Poll Timeout', 'Return Video');
  return b.wf;
}

// ============================================================== 6. upload ===
function buildUpload() {
  const b = workflow('YT · Upload',
    'Sub-workflow. Uploads an APPROVED video privately with the native YouTube node (resumable, OAuth refresh), then ' +
    'tries the thumbnail (403 until the channel is verified; cosmetic). IN: config, gate, video. OUT: { ok, youtube_id } or { ok:false, error }.');
  b.add(startTrigger(P(0, 0)));
  b.add(code('Build Description', P(1, 0), readCode('description-lib.js') + '\n' + readCode('build-description.js')));
  b.add(http('Download Video', P(2, 0), { url: '={{ ' + START + '.video.files.final_url }}', options: { response: { response: { responseFormat: 'file' } }, timeout: 600000 } },
    { onError: 'continueErrorOutput' }));
  b.add({ name: 'YouTube · Upload Video', type: 'n8n-nodes-base.youTube', typeVersion: 1, position: P(3, 0), onError: 'continueErrorOutput',
    parameters: { resource: 'video', operation: 'upload', title: "={{ $('Build Description').first().json.title }}", regionCode: 'US', categoryId: '27',
      options: { description: "={{ $('Build Description').first().json.description }}", privacyStatus: "={{ $('Build Description').first().json.privacy_status }}",
        tags: "={{ $('Build Description').first().json.tags.join(',') }}" } } });
  b.add(http('Download Thumbnail', P(4, 0), { url: '={{ ' + START + '.video.files.thumbnail_url }}', options: { response: { response: { responseFormat: 'file' } }, timeout: 120000 } },
    { onError: 'continueRegularOutput' }));
  b.add(http('YouTube · Set Thumbnail', P(5, 0), {
    method: 'POST', url: "=https://www.googleapis.com/youtube/v3/thumbnails/set?videoId={{ $('YouTube · Upload Video').first().json.uploadId }}",
    authentication: 'predefinedCredentialType', nodeCredentialType: 'youTubeOAuth2Api', sendBody: true, contentType: 'binaryData', inputDataFieldName: 'data',
    options: { timeout: 120000 },
  }, { onError: 'continueRegularOutput', retryOnFail: false, maxTries: undefined, waitBetweenTries: undefined }));
  b.add({ name: 'Return Upload', type: 'n8n-nodes-base.set', typeVersion: 3.5, position: P(6, 0),
    parameters: { mode: 'manual', includeOtherFields: false, options: {}, assignments: { assignments: [
      { id: 'u0', name: 'ok', value: true, type: 'boolean' },
      // The YouTube node returns the new id as uploadId, NOT id (repo CLAUDE.md).
      { id: 'u1', name: 'youtube_id', value: "={{ $('YouTube · Upload Video').first().json.uploadId }}", type: 'string' },
      { id: 'u2', name: 'privacy', value: "={{ $('Build Description').first().json.privacy_status }}", type: 'string' },
    ] } } });
  failReturn(b, P(3, 1), 'upload');
  b.link('Start', 'Build Description');
  b.link('Build Description', 'Download Video');
  b.link('Download Video', 'YouTube · Upload Video');
  b.link('Download Video', 'Return Failure', 1);
  b.link('YouTube · Upload Video', 'Download Thumbnail');
  b.link('YouTube · Upload Video', 'Return Failure', 1);
  b.link('Download Thumbnail', 'YouTube · Set Thumbnail');
  b.link('YouTube · Set Thumbnail', 'Return Upload');
  return b.wf;
}

// ============================================================== 7. errors ===
function buildErrors() {
  const b = workflow('YT · Error Handler', 'Error workflow for YT · Autopilot: emails the real error, node and execution link.');
  b.add({ name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: P(0, 0), parameters: {} });
  b.add(code('Write Error Email', P(1, 0), readCode('email-kit.js') + '\n' + readCode('write-error-email.js')));
  b.add(gmailSend('Email · Workflow Error', P(2, 0)));
  b.link('Error Trigger', 'Write Error Email');
  b.link('Write Error Email', 'Email · Workflow Error');
  return b.wf;
}

// ================================================================ 0. main ===
const CONFIG_NODE = { runtime: RUNTIME, models: MODELS };
const CFGX = "$('Config').first().json";
const CV = "$('Create Video').first().json";
// Every RETURN select runs from a one-row scalar, so the node always emits one item even
// when nothing matched (repo CLAUDE.md: a Postgres node with zero rows stops the branch).
const versionInfo = (cte, extra = '') =>
  'SELECT v.title, x.version AS video_version' + extra + ' FROM (SELECT 1) one LEFT JOIN ' + cte + ' x ON true LEFT JOIN videos v ON v.id = x.video_id;';
const errText = "String(($json.error && ($json.error.message || $json.error)) || $json.reason || 'unknown error').slice(0, 1500)";

function buildMain() {
  const b = workflow('YT · Autopilot',
    'Weekly AI × radiography video, GymRamp style. Pick topic → research → analyse → script + claim gate → ' +
    'render (8101, radiography brand) → review email (preview attached) → wait for approval → private YouTube upload. ' +
    'Spec: workflows/yt-cross-domain-autopilot/SPEC-gymramp-style.md');
  const yt = (name, pos, q, params, extra = {}) => b.add(pg(name, pos, q, params, { onError: 'continueErrorOutput', ...extra }));
  b.add({
    name: 'Weekly 09:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: P(0, 0),
    parameters: { rule: { interval: [{ field: 'weeks', weeksInterval: 1, triggerAtDay: [5], triggerAtHour: 9 }] } },
  });
  b.add(setRaw('Config', P(1, 0), CONFIG_NODE));
  b.add(execWf('Pick Topic', P(2, 0), '__WF_TOPIC__', { config: '={{ ' + CFGX + ' }}' }));
  b.add(ifTrue('Topic OK?', P(3, 0), '={{ $json.ok }}'));
  yt('Create Video', P(4, 0), [
    'WITH v AS (INSERT INTO videos (topic_key, title) VALUES ($1, $2) ON CONFLICT (topic_key) DO UPDATE SET title = EXCLUDED.title RETURNING id),',
    'n AS (SELECT COALESCE(MAX(version), 0) + 1 AS version FROM video_versions WHERE video_id = (SELECT id FROM v)),',
    'ins AS (INSERT INTO video_versions (video_id, version) SELECT (SELECT id FROM v), version FROM n RETURNING id, video_id, version)',
    'SELECT video_id, id AS version_id, version AS video_version, $2::text AS title, $1::text AS topic_key FROM ins;',
  ], ['$json.topic_key', '$json.title_hint']);
  b.add(execWf('Research', P(5, 0), '__WF_RESEARCH__', { config: '={{ ' + CFGX + ' }}', topic: "={{ $('Pick Topic').first().json }}" }));
  b.add(ifTrue('Research OK?', P(6, 0), '={{ $json.ok }}'));
  b.add(execWf('Analysis', P(7, 0), '__WF_ANALYSIS__', { config: '={{ ' + CFGX + ' }}', topic: "={{ $('Pick Topic').first().json }}", evidence: '={{ $json.evidence }}' }));
  b.add(ifTrue('Produce?', P(8, 0), '={{ $json.ok && $json.produce }}'));
  yt('Record Not Produced', P(9, 2), [
    "WITH x AS (UPDATE video_versions SET status = 'not_produced', failure = jsonb_build_object('reason', $2::text), updated_at = now() WHERE id = $1 RETURNING video_id, version)",
    versionInfo('x', ', $2::text AS detail'),
  ], [CV + '.version_id', "$json.reason || $json.error || 'not enough evidence'"]);
  b.add(execWf('Build Script', P(9, 0), '__WF_SCRIPT__', {
    config: '={{ ' + CFGX + ' }}', topic: "={{ $('Pick Topic').first().json }}", evidence: '={{ $json.evidence }}', analysis: '={{ $json }}',
  }));
  b.add(ifTrue('Script Passed?', P(10, 0), '={{ $json.ok && $json.passed }}'));
  yt('Record Gate Blocked', P(11, 2), [
    "WITH x AS (UPDATE video_versions SET status = CASE WHEN $3::boolean THEN 'gate_blocked' ELSE 'failed' END, gate_report = $2::jsonb,",
    "                  failure = CASE WHEN $3::boolean THEN NULL ELSE jsonb_build_object('detail', $4::text) END, updated_at = now() WHERE id = $1 RETURNING video_id, version)",
    versionInfo('x', ", ($2::jsonb)->'blocking' AS blocking, $4::text AS detail"),
  ], [CV + '.version_id', 'JSON.stringify({ blocking: $json.blocking || [], advisory: $json.advisory || [], words: $json.words })', '$json.ok === true', "$json.error || ''"]);
  yt('Save Script', P(11, 0), [
    "WITH u AS (UPDATE video_versions SET status = 'rendering', script = $2::jsonb, gate_report = $3::jsonb, updated_at = now() WHERE id = $1 RETURNING id),",
    "s AS (INSERT INTO video_sources (version_id, source_id, marker) SELECT $1, (r->>'source_id')::bigint, r->>'marker'",
    "      FROM jsonb_array_elements($4::jsonb) r WHERE r->>'source_id' IS NOT NULL ON CONFLICT DO NOTHING RETURNING 1),",
    "c AS (INSERT INTO claims (version_id, section_no, text, markers, status)",
    "      SELECT $1, (c->>'section_no')::int, c->>'text', ARRAY(SELECT jsonb_array_elements_text(c->'markers')), c->>'status'",
    '      FROM jsonb_array_elements($5::jsonb) c RETURNING 1)',
    'SELECT (SELECT count(*) FROM u) AS versions, (SELECT count(*) FROM s) AS sources, (SELECT count(*) FROM c) AS claims;',
  ], [CV + '.version_id', 'JSON.stringify($json.script)', 'JSON.stringify({ advisory: $json.advisory, words: $json.words, narration_chars: $json.narration_chars, revised: $json.revised })',
    'JSON.stringify($json.references)', 'JSON.stringify($json.claims)']);
  b.add(execWf('Produce Video', P(12, 0), '__WF_VIDEO__', {
    config: '={{ ' + CFGX + ' }}', gate: "={{ $('Build Script').first().json }}", version_id: '={{ ' + CV + '.version_id }}',
    video_version: '={{ ' + CV + '.video_version }}', topic_key: '={{ ' + CV + '.topic_key }}', attempt: '={{ $json.next_attempt || 1 }}',
  }));
  b.add(switchEq('Video Result', P(13, 0), [{ key: 'done', left: '={{ $json.status }}', right: 'done' }, { key: 'qa_failed', left: '={{ $json.status }}', right: 'qa_failed' }]));
  const renderSql = (status) => [
    'WITH r AS (INSERT INTO video_renders (version_id, attempt, job_id, status, qa, tts_provider, render_seconds) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)',
    '           ON CONFLICT (version_id, attempt) DO UPDATE SET status = EXCLUDED.status, qa = EXCLUDED.qa RETURNING id),',
    "x AS (UPDATE video_versions SET status = '" + status + "', " + (status === 'failed' ? "failure = jsonb_build_object('reason', 'qa_failed', 'detail', $8::text), " : '') +
    'updated_at = now() WHERE id = $1 RETURNING video_id, version)',
    versionInfo('x', ', $8::text AS detail'),
  ];
  const renderParams = [CV + '.version_id', '$json.attempt', '$json.job_id', '$json.status', 'JSON.stringify({ qa_result: $json.qa_result, files: $json.files, transcript_source: $json.transcript_source, tts_fallback_reason: $json.tts_fallback_reason })',
    '$json.tts_provider', '$json.render_seconds', "$json.error || ('QA ' + ($json.qa_result || 'failed'))"];
  yt('Record Render', P(14, 0), renderSql('in_review'), renderParams);
  yt('Record Held', P(14, 1.5), renderSql('failed'), renderParams);
  b.add(code('Build Review Message', P(15, 0), readCode('email-kit.js') + '\n' + readCode('description-lib.js') + '\n' + readCode('build-review-message.js')));
  b.add(http('Download Preview', P(16, 0), { url: "={{ $('Produce Video').last().json.files.preview_url }}", options: { response: { response: { responseFormat: 'file' } }, timeout: 120000 } },
    { onError: 'continueErrorOutput' }));
  b.add({
    name: 'Email · Review', type: 'n8n-nodes-base.gmail', typeVersion: 2.2, position: P(17, 0), onError: 'continueErrorOutput',
    parameters: {
      sendTo: RUNTIME.notify_email, subject: "={{ $('Build Review Message').first().json.subject }}", emailType: 'html',
      message: "={{ $('Build Review Message').first().json.html }}",
      options: { appendAttribution: false, senderName: 'YT Autopilot', attachmentsUi: { attachmentsBinary: [{ property: 'data' }] } },
    },
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
  });
  // A failed preview download must not cost the review of a finished video: the same email,
  // without the attachment and saying so. The video itself is on the worker either way.
  b.add({
    ...gmailSend('Email · Review (no preview)', P(17, 1.5), { onError: 'continueErrorOutput' }),
    parameters: {
      sendTo: RUNTIME.notify_email, subject: "={{ $('Build Review Message').first().json.subject }}", emailType: 'html',
      message: "={{ '<p><b>The preview could not be attached</b> (' + (($json.error && $json.error.message) || 'download failed') + '). The video was rendered and passed QA.</p>' + $('Build Review Message').first().json.html }}",
      options: { appendAttribution: false, senderName: 'YT Autopilot' },
    },
  });
  b.add({
    name: 'Wait For Decision', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: P(18, 0), webhookId: uuid('yt-review-form'),
    parameters: {
      resume: 'form', incomingAuthentication: 'basicAuth', formTitle: 'YT Autopilot — video review',
      formDescription: 'Approving uploads this video to YouTube as a private video. Request changes closes this version. Regenerate renders the video again from the same approved script.',
      formFields: { values: [
        { fieldLabel: 'Decision', fieldType: 'dropdown', requiredField: true,
          fieldOptions: { values: [{ option: 'Approve and upload' }, { option: 'Request changes' }, { option: 'Regenerate video' }] } },
        { fieldLabel: 'Comments', fieldType: 'textarea', placeholder: 'Optional.' },
      ] },
      limitWaitTime: true, limitType: 'afterTimeInterval', resumeAmount: RUNTIME.review_wait_days, resumeUnit: 'days', responseMode: 'onReceived',
      options: { appendAttribution: false, respondWithOptions: { values: { respondWith: 'text', formSubmittedText: 'Thank you. Your decision has been recorded.' } } },
    },
  });
  b.add(code('Normalize Decision', P(19, 0), 'normalize-decision.js'));
  yt('Record Review', P(20, 0), [
    'WITH r AS (INSERT INTO reviews (version_id, decision, comments) VALUES ($1, $2, $3) RETURNING id),',
    'x AS (UPDATE video_versions SET status = $4, updated_at = now() WHERE id = $1 RETURNING video_id, version)',
    versionInfo('x', ', $2::text AS decision, $3::text AS comments'),
  ], [CV + '.version_id', '$json.decision', '$json.comments', '$json.status']);
  b.add(switchEq('Decision', P(21, 0), ['approve', 'changes', 'regenerate'].map((k) => ({ key: k, left: '={{ $json.decision }}', right: k }))));
  b.add(execWf('Upload · Call', P(22, -1), '__WF_UPLOAD__', {
    config: '={{ ' + CFGX + ' }}', gate: "={{ $('Build Script').first().json }}", video: "={{ $('Produce Video').last().json }}",
  }));
  b.add(ifTrue('Upload OK?', P(23, -1), '={{ $json.ok }}'));
  yt('Mark Uploaded', P(24, -1), [
    'WITH u AS (INSERT INTO uploads (version_id, youtube_id, privacy) VALUES ($1, $2, $3) ON CONFLICT (version_id) DO NOTHING RETURNING 1),',
    "x AS (UPDATE video_versions SET status = 'uploaded', updated_at = now() WHERE id = $1 RETURNING video_id, version)",
    versionInfo('x', ', $2::text AS youtube_id'),
  ], [CV + '.version_id', '$json.youtube_id', '$json.privacy']);
  b.add({ name: 'Next Attempt', type: 'n8n-nodes-base.set', typeVersion: 3.5, position: P(22, 1),
    parameters: { mode: 'manual', includeOtherFields: false, options: {}, assignments: { assignments: [
      { id: 'n0', name: 'next_attempt', value: "={{ ($('Produce Video').last().json.attempt || 1) + 1 }}", type: 'number' }] } } });
  b.add(pg('Mark Failed', P(14, 3.5), [
    "WITH x AS (UPDATE video_versions SET status = 'failed', failure = jsonb_build_object('detail', $2::text), updated_at = now() WHERE id = $1 RETURNING video_id, version)",
    versionInfo('x', ', $2::text AS detail'),
  ], [CV + '.version_id', errText], { onError: 'continueRegularOutput' }));

  const kinds = [['No Video', 'no_video'], ['Needs Changes', 'needs_changes'], ['Held', 'held'], ['Uploaded', 'uploaded'],
    ['Changes Noted', 'changes_noted'], ['Expired', 'expired'], ['Stopped', 'stopped']];
  kinds.forEach(([label, kind], i) => {
    b.add(emailWriter('Write ' + label + ' Email', P(25, i - 2), kind));
    b.add(gmailSend('Email · ' + label, P(26, i - 2)));
    b.link('Write ' + label + ' Email', 'Email · ' + label);
  });

  b.link('Weekly 09:00', 'Config');
  b.link('Config', 'Pick Topic');
  b.link('Pick Topic', 'Topic OK?');
  b.link('Topic OK?', 'Create Video', 0);
  b.link('Topic OK?', 'Write No Video Email', 1);
  b.link('Create Video', 'Research');
  b.link('Create Video', 'Write Stopped Email', 1);
  b.link('Research', 'Research OK?');
  b.link('Research OK?', 'Analysis', 0);
  b.link('Research OK?', 'Mark Failed', 1);
  b.link('Analysis', 'Produce?');
  b.link('Produce?', 'Build Script', 0);
  b.link('Produce?', 'Record Not Produced', 1);
  b.link('Record Not Produced', 'Write No Video Email');
  b.link('Record Not Produced', 'Mark Failed', 1);
  b.link('Build Script', 'Script Passed?');
  b.link('Script Passed?', 'Save Script', 0);
  b.link('Script Passed?', 'Record Gate Blocked', 1);
  b.link('Record Gate Blocked', 'Write Needs Changes Email');
  b.link('Record Gate Blocked', 'Mark Failed', 1);
  b.link('Save Script', 'Produce Video');
  b.link('Save Script', 'Mark Failed', 1);
  b.link('Produce Video', 'Video Result');
  b.link('Video Result', 'Record Render', 0);
  b.link('Video Result', 'Record Held', 1);
  b.link('Video Result', 'Mark Failed', 2);
  b.link('Record Render', 'Build Review Message');
  b.link('Record Render', 'Mark Failed', 1);
  b.link('Record Held', 'Write Held Email');
  b.link('Record Held', 'Mark Failed', 1);
  b.link('Build Review Message', 'Download Preview');
  b.link('Download Preview', 'Email · Review');
  b.link('Download Preview', 'Email · Review (no preview)', 1);
  b.link('Email · Review (no preview)', 'Wait For Decision');
  b.link('Email · Review (no preview)', 'Mark Failed', 1);
  b.link('Email · Review', 'Wait For Decision');
  b.link('Email · Review', 'Mark Failed', 1);
  b.link('Wait For Decision', 'Normalize Decision');
  b.link('Normalize Decision', 'Record Review');
  b.link('Record Review', 'Decision');
  b.link('Record Review', 'Mark Failed', 1);
  b.link('Decision', 'Upload · Call', 0);
  b.link('Decision', 'Write Changes Noted Email', 1);
  b.link('Decision', 'Next Attempt', 2);
  b.link('Decision', 'Write Expired Email', 3);
  b.link('Next Attempt', 'Produce Video');
  b.link('Upload · Call', 'Upload OK?');
  b.link('Upload OK?', 'Mark Uploaded', 0);
  b.link('Upload OK?', 'Mark Failed', 1);
  b.link('Mark Uploaded', 'Write Uploaded Email');
  b.link('Mark Uploaded', 'Mark Failed', 1);
  b.link('Mark Failed', 'Write Stopped Email');
  // No overall limit (-1): a run woken by the day-6 review expiry resumes with its original start
  // time and any positive limit would cancel it before "Email · Expired" (probe executions 811/812).
  // Each step is bounded on its own: HTTP timeouts, the render poll cap, the review wait.
  b.wf.settings = { executionOrder: 'v1', errorWorkflow: '__WF_ERRORS__', timezone: 'Africa/Lagos', executionTimeout: -1 };
  return b.wf;
}

// ================================================================= guards ===
function guard(workflows, runtime = RUNTIME) {
  if (runtime.privacy_status !== 'private') throw new Error('privacy_status must be "private" (ElevenLabs free tier: no commercial rights)');
  if (!String(runtime.tts_attribution_text || '').trim()) throw new Error('tts_attribution_text is empty (ElevenLabs free tier requires attribution)');
  for (const wf of Object.values(workflows)) {
    const names = new Set(wf.nodes.map((n) => n.name));
    for (const [from, byType] of Object.entries(wf.connections)) {
      if (!names.has(from)) throw new Error(wf.name + ': connection from unknown node ' + from);
      for (const ports of Object.values(byType)) for (const port of ports) for (const t of port) {
        if (!names.has(t.node)) throw new Error(wf.name + ': connection to unknown node ' + t.node);
      }
    }
    for (const n of wf.nodes) {
      if (n.credentials) throw new Error(wf.name + ': credentials block on "' + n.name + '"');
      if (n.name === 'Video · Start Job' && (n.retryOnFail || n.maxTries)) {
        throw new Error(wf.name + ': retryOnFail on "Video · Start Job" could pay for narration twice');
      }
      if (n.type === 'n8n-nodes-base.code' && !/^\s*\/\/ Why Code:/.test(n.parameters.jsCode || '')) {
        throw new Error(wf.name + ': Code node "' + n.name + '" must start with "// Why Code:"');
      }
    }
    const refs = JSON.stringify(wf).match(/\$\('([^']+)'\)\.item\.json/g);
    if (refs) throw new Error(wf.name + ': cross-node .item reference(s): ' + [...new Set(refs)].join(', '));
  }
}

function buildAll() {
  return {
    errors: buildErrors(), topic: buildTopic(), research: buildResearch(), analysis: buildAnalysis(),
    script: buildScript(), video: buildVideo(), upload: buildUpload(), main: buildMain(),
  };
}

function write(workflows) {
  guard(workflows);
  for (const [key, wf] of Object.entries(workflows)) {
    const out = { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: wf.settings, meta: { description: wf._description } };
    fs.writeFileSync(path.join(ROOT, key + '.workflow.json'), JSON.stringify(out, null, 2) + '\n');
    console.log(key.padEnd(9) + String(wf.nodes.length).padStart(3) + ' nodes  ' + wf.name);
  }
}

module.exports = { buildAll, guard, CONFIG, prompt, readCode };
if (require.main === module) write(buildAll());
