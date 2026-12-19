// Why Code: calls the shared describe() so the upload matches what the reviewer approved.
// n8n Code node: "Build Description"   (YT · Upload) — description-lib.js is prepended at build time.

const start = $('Start').first().json;
const d = describe(start.gate, start.video && start.video.tts_provider, start.config.runtime.tts_attribution_text);
return [{ json: { ...d, privacy_status: start.config.runtime.privacy_status }, pairedItem: { item: 0 } }];
