// Why Code: folds the storyboard pre-check and the one pacing rewrite into the script result, from whichever branch ran.
// n8n Code node: "Return Script"   (YT · Build Script, its last node on every path)
//
// The worker's storyboard refuses 14 s with nothing new on screen, and on the first live
// render it did so after the voice was paid for. Build Script therefore asks the worker for
// the same check on estimated timings (free) once the script has passed. Problems get ONE
// rewrite, gated and pre-checked again; if pacing still fails the script is blocked here, so
// "Needs changes" goes out before any voice credit is spent. A pre-check that could not be
// reached does not block: the worker runs it again before voicing.
//
// first(0) throughout: several of these nodes reach this one only by their error output.

const f = $('Finalize Script').first(0).json;
const pre = $('Storyboard Precheck');
if (!f.passed || !pre.isExecuted) return [{ json: f, pairedItem: { item: 0 } }];

const result = (n) => {
  const it = n.isExecuted ? n.first(0) : null;
  const j = it && it.json;
  return j && typeof j.ok === 'boolean' ? j : null;
};
const p1 = result(pre);
if (!p1) {
  return [{ json: { ...f, pacing: 'unchecked', advisory: f.advisory.concat([{ code: 'PRECHECK_UNAVAILABLE', where: 'storyboard',
    detail: 'The storyboard pre-check could not be reached; the worker checks again before voicing.' }]) }, pairedItem: { item: 0 } }];
}
if (p1.ok) return [{ json: { ...f, pacing: 'ok' }, pairedItem: { item: 0 } }];

const gateNode = $('Claim Gate · Pacing');
const g = gateNode.isExecuted ? gateNode.first(0).json : null;
const p2 = result($('Storyboard Precheck · Pacing'));
if (g && g.passed && p2 && p2.ok) {
  // The rewrite is the result. Judge notes quote the earlier wording, but they still point the
  // reviewer at the claims worth a second look.
  const judged = f.advisory.filter((a) => /^EDITOR/.test(a.code));
  return [{ json: { ...f, ...g, passed: true, pacing: 'rewritten', advisory: (g.advisory || []).concat(judged) }, pairedItem: { item: 0 } }];
}
const problems = (p2 && !p2.ok ? p2.problems : p1.problems) || [];
const blocking = problems.map((p) => ({ code: 'STORYBOARD_PACING', where: 'storyboard', detail: p }))
  .concat(g && !g.passed ? g.blocking || [] : []);
return [{ json: { ...f, passed: false, pacing: 'failed', blocking }, pairedItem: { item: 0 } }];
