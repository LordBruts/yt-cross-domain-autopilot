// Why Code: turns the Error Trigger payload into the error email; email-kit.js is prepended at build time.
// n8n Code node: "Write Error Email"   (YT · Error Handler)

const e = $input.first().json || {};
const ex = e.execution || {};
const err = ex.error || {};
const body = para('A YT Autopilot workflow failed in a way its own error handling did not catch.') +
  para('<b>Workflow:</b> ' + esc((e.workflow || {}).name || 'unknown') + '<br><b>Node:</b> ' + esc(ex.lastNodeExecuted || err.node?.name || 'unknown') +
    '<br><b>Execution:</b> ' + esc(ex.id || 'n/a')) +
  heading('Error') + para(esc(String(err.message || err.description || 'unknown error').slice(0, 1500))) +
  (ex.url ? button(ex.url, 'Open the execution') : '') +
  heading('What next') + para('Nothing was uploaded by the failed run. Open the execution to see the node input; fix and re-run only after reading it.');
return [{ json: { subject: 'Workflow error: ' + ((e.workflow || {}).name || 'YT Autopilot'), html: page('Workflow error', body) }, pairedItem: { item: 0 } }];
