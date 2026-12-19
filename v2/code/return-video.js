// Why Code: three different inputs (a job status, an HTTP error item, a poll-limit marker) collapse into one return contract.
// n8n Code node: "Return Video"   (YT · Produce Video)
//
// A 404 from the worker means it no longer knows the job (it restarted mid-render, and
// interrupted jobs are not resumed): reported as a failure the caller can act on, never
// polled until the execution timeout.

const j = $input.first().json || {};
const byName = Object.fromEntries((Array.isArray(j.files) ? j.files : []).map((f) => [f.filename, f.url]));

let status = j.status;
let error = j.error ? String(j.error.message || j.error.description || j.error).slice(0, 1500) : null;
if (j.poll_timeout) {
  status = 'failed';
  error = 'the render timed out: the worker was still "' + (j.status || 'running') + '" at the poll limit';
} else if (!['done', 'qa_failed', 'failed'].includes(status)) {
  status = 'failed';
  error = /\b404\b/.test(error || '') ? 'the worker lost the job (restart?): ' + error : error || 'unexpected job status "' + j.status + '"';
}

return [{
  json: {
    ok: status === 'done',
    status,
    job_id: j.job_id || null,
    attempt: j.attempt || null,
    qa_result: j.qa_result || null,
    tts_provider: j.tts_provider || null,
    tts_fallback_reason: j.tts_fallback_reason || null,
    transcript_source: j.transcript_source || null,
    render_seconds: j.render_seconds || null,
    error,
    files: {
      final_url: byName['final.mp4'] || null,
      preview_url: byName['preview.mp4'] || null,
      thumbnail_url: byName['thumbnail.png'] || null,
      storyboard_url: byName['storyboard.json'] || null,
      qa_url: byName['VIDEO_QA_REPORT.md'] || byName['video_qa.json'] || null,
    },
  },
  pairedItem: { item: 0 },
}];
