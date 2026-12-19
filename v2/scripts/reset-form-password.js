#!/usr/bin/env node
/**
 * Sets a new password on the review form's login ("YT Review Form Login", user "reviewer").
 *
 *   read -s "YT_FORM_PASSWORD?New review password: " && export YT_FORM_PASSWORD && \
 *     node v2/scripts/reset-form-password.js; unset YT_FORM_PASSWORD
 *
 * Updates the credential IN PLACE (PATCH, same id): deleting and re-creating it would give it a
 * new id, the deployed Wait node would point at nothing, and a run already waiting for review
 * would fail to resume. The password arrives only through the environment and goes only to n8n.
 */

const { CONFIG, n8nConfig, api, readJson } = require('./lib');

async function main() {
  const password = process.env.YT_FORM_PASSWORD;
  if (!password) {
    console.error('Set YT_FORM_PASSWORD (the new review form password).');
    process.exit(1);
  }
  const cred = (readJson(CONFIG, {}).credentials || {}).reviewForm;
  if (!cred || !cred.id) throw new Error('no reviewForm credential id in ' + CONFIG + ' -- run create-credentials.js first');
  await api(n8nConfig(), 'PATCH', '/api/v1/credentials/' + cred.id,
    { type: 'httpBasicAuth', data: { user: 'reviewer', password } });
  console.log('password updated on "' + cred.name + '" (id ' + cred.id + '), user "reviewer"');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
