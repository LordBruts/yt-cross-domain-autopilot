// Why Code: assembles the review email from four upstream nodes; email-kit.js and description-lib.js are prepended at build time.
// n8n Code node: "Build Review Message"   (YT · Autopilot)
//
// Everything a reviewer needs to approve without opening n8n: the preview video
// (attached by the Gmail node), which voice was used and why, the QA result, every
// claim with its source, the statements worth a second look, and the YouTube title and
// description exactly as they will be uploaded. The button opens the Wait form behind
// basic auth; it uses the public n8n URL, so it works from a phone.

const cfg = $('Config').first().json;
const v = $('Create Video').first().json;
const gate = $('Build Script').first().json;
const video = $('Produce Video').last().json;
const d = describe(gate, video.tts_provider, cfg.runtime.tts_attribution_text);
const byMarker = new Map((gate.references || []).map((r) => [r.marker, r]));

const voice = video.tts_provider === 'elevenlabs'
  ? 'ElevenLabs'
  : 'edge-tts (free fallback)' + (video.tts_fallback_reason ? ' — ElevenLabs was not used: ' + video.tts_fallback_reason : '');
const qa = 'QA ' + esc(video.qa_result || 'n/a') + ' on attempt ' + esc(video.attempt) +
  (video.transcript_source === 'tts_timings' ? ' (narration check used the voice\'s own timings, not an independent transcript)' : '') +
  (video.render_seconds ? ' · rendered in ' + Math.round(video.render_seconds) + ' s' : '');

const claims = (gate.claims || []).map((c) => esc(c.text) + ' <span style="color:' + KIT.muted + ';">— ' +
  (c.markers || []).map((m) => esc((byMarker.get(m) || {}).citation || m)).join('; ') + ' · ' + esc(c.status) + '</span>');
const advisory = (gate.advisory || []).map((a) => '<b>' + esc(a.code) + '</b>: ' + esc(a.detail || a.quote || ''));
const refs = (gate.references || []).map((r) => esc(r.n + '. ' + r.citation) + (r.url ? ' <a href="' + esc(r.url) + '">' + esc(r.url) + '</a>' : ''));

const body =
  para('A new video is ready for your review. The 960×540 preview is attached. Nothing has been uploaded.') +
  para('<b>Voice:</b> ' + esc(voice) + '<br><b>Checks:</b> ' + qa) +
  button($execution.resumeFormUrl, 'Approve, request changes or regenerate') +
  para('The form asks for the review login. Approving uploads the video to YouTube as <b>private</b>.', 'color:' + KIT.muted + ';font-size:13px;') +
  heading('YouTube title') + para(esc(d.title)) +
  heading('YouTube description') + para(esc(d.description).replace(/\n/g, '<br>'), 'font-size:13px;') +
  heading('Statements worth a second look') + list(advisory) +
  heading('Every claim and its source') + list(claims) +
  heading('Sources') + list(refs);

return [{
  json: { subject: 'Review: ' + (gate.script.title || v.title) + ' (v' + v.video_version + ')', html: page('Ready for your review', body) },
  pairedItem: { item: 0 },
}];
