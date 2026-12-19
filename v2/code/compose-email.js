// Why Code: one composer for every status email; email-kit.js is prepended and __KIND__ is replaced at build time.
// n8n Code node: "Write … Email"   (YT · Autopilot)
//
// Each email says what happened, why, and what to do next, in plain English. The input
// is the Record/Mark node just before it, whose SQL RETURNs the fields used here, or a
// sub-workflow's ok:false result.

const KIND = '__KIND__';
const j = $input.first().json || {};
const title = j.title || j.title_hint || "This week's video";
const detail = String(j.detail || j.reason || j.error || '').trim();
const items = (Array.isArray(j.blocking) ? j.blocking : []).slice(0, 12).map((b) => '<b>' + esc(b.code) + '</b> (' + esc(b.where) + '): ' + esc(b.detail));
const T = {
  no_video: ['No video this week', 'No video was produced this week.',
    'Nothing was rendered or uploaded, and no voice credits were used. The next run is next week; there is nothing to do.'],
  needs_changes: ['Script blocked before production', 'The script did not pass the claim checks, even after one automatic revision.',
    'No voice credits were used. The next run is next week. If the same problem keeps appearing, the writer prompt needs attention.'],
  held: ['Video held for manual review', 'The video failed its quality checks three times.',
    'Nothing was uploaded. The QA report is on the video worker (port 8101) for this job.'],
  uploaded: ['Uploaded to YouTube (private)', 'Your approved video is on YouTube as a private video.',
    'Make it public in YouTube Studio when you are ready. The ElevenLabs free tier requires the credit line in the description to stay.'],
  changes_noted: ['Changes requested', 'Your request for changes is recorded and the video was not uploaded.',
    'This version is closed. Next week\'s run starts a new topic.'],
  expired: ['Review expired', 'Nobody answered the review within 6 days, so the video was not uploaded.',
    'Nothing else happens to this version. Next week\'s run is independent.'],
  stopped: ['Production stopped', 'A step failed and production stopped.',
    'Nothing was uploaded. The error is below; the n8n execution has the full detail.'],
}[KIND];
let body = para(esc(T[1])) + para('<b>Video:</b> ' + esc(title) + (j.video_version ? ' (v' + esc(j.video_version) + ')' : ''));
if (j.youtube_id) body += para('<a href="https://youtu.be/' + esc(j.youtube_id) + '">https://youtu.be/' + esc(j.youtube_id) + '</a>');
if (detail) body += heading('Why') + para(esc(detail));
if (items.length) body += heading('What the checks found') + list(items);
if (j.comments) body += heading('Your comments') + para(esc(j.comments));
body += heading('What next') + para(esc(T[2]));
return [{ json: { subject: T[0] + ': ' + title, html: page(T[0], body) }, pairedItem: { item: 0 } }];
