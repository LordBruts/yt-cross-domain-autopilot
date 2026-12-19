// Why Code: shared helper, prepended to the nodes that need it — the review email shows the exact description the upload will send.
// description-lib.js — the YouTube title, description and tags, computed in ONE place.
//
// Prepended (not a node of its own) to "Build Description" (YT · Upload) and to
// "Build Review Message" (YT · Autopilot), so what the reviewer approves is byte-for-byte
// what is uploaded. The ElevenLabs credit is added only when ElevenLabs voiced the video:
// an unconditional line would credit a vendor that had nothing to do with an edge-tts run.

// YouTube rejects < and > in a title or description, and study titles carry them ("<5 mSv").
const noAngles = (t) => String(t).replace(/</g, '‹').replace(/>/g, '›');

function describe(gate, ttsProvider, attribution) {
  const seo = (gate.script && gate.script.seo) || {};
  const title = String(seo.title || gate.script.title || 'Untitled').replace(/\s+/g, ' ').trim().slice(0, 100);
  const refs = (gate.references || []).map((r) => r.n + '. ' + r.citation + (r.url ? ' ' + r.url : ''));
  let description = String(seo.description || '').trim();
  if (refs.length) description += '\n\nSources:\n' + refs.join('\n');
  if (ttsProvider === 'elevenlabs' && String(attribution || '').trim()) description += '\n\n' + attribution.trim();
  const tags = [];
  let len = 0;
  for (const t of Array.isArray(seo.tags) ? seo.tags : []) {
    const tag = String(t).replace(/[<>,]/g, '').trim();
    if (!tag || len + tag.length + 1 > 450) continue;
    tags.push(tag);
    len += tag.length + 1;
  }
  return { title: noAngles(title), description: noAngles(description).slice(0, 4900), tags };
}
