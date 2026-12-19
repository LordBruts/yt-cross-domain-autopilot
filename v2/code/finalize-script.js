// Why Code: picks the version that passed last (writer, revision or editor rewrite) and folds the judge's findings in as advisory — the judge never blocks.
// n8n Code node: "Finalize Script"   (YT · Build Script)
//
// The judge is a different vendor from the writer, so it does not share the writer's
// blind spots. Findings it marks "fix" (wrong, unsafe or misleading) get ONE editor rewrite
// upstream, which must pass the claim gate again. An accepted rewrite becomes the result and
// its recheck replaces the first findings; a rejected or failed rewrite keeps the version that
// already passed, and the reviewer is told why. A judge that failed or never ran (the script
// was blocked) contributes nothing.

// first(0), never first(): with no branch, n8n reads the output that links the node HERE, and
// Judge Script reaches this node only through its error output, which is empty on success.
const findingsOf = (name) => {
  const n = $(name);
  if (!n.isExecuted) return [];
  const it = n.first(0);
  const j = (it && it.json) || {};
  const o = j.output && typeof j.output === 'object' ? j.output : j;
  return Array.isArray(o.findings) ? o.findings : [];
};
const asAdvisory = (f) => ({ code: f.severity === 'fix' ? 'EDITOR_FIX' : 'EDITOR', where: 'judge',
  detail: String(f.quote || '') + ' — ' + String(f.why || '') });

const retry = $('Claim Gate · Retry');
const before = retry.isExecuted ? retry.first(0).json : $('Claim Gate').first(0).json;
const editorGate = $('Claim Gate · Editor');
const editor = editorGate.isExecuted ? editorGate.first(0).json : null;
const edited = !!(editor && editor.passed);
const first = findingsOf('Judge Script');

const g = edited ? editor : before;
const advisory = (g.advisory || []).concat((edited ? findingsOf('Judge · Recheck') : first).map(asAdvisory));
if (editor && !editor.passed) {
  advisory.push({ code: 'EDITOR_REWRITE_REJECTED', where: 'judge',
    detail: 'The automatic rewrite for the editor findings failed the claim gate (' + (editor.blocking || []).map((b) => b.code).join(', ') +
      '), so the earlier version is kept.' });
}
return [{ json: { ok: true, revised: retry.isExecuted, ...g, edited, editor_fixes: edited ? first.filter((f) => f.severity === 'fix') : [], advisory },
  pairedItem: { item: 0 } }];
