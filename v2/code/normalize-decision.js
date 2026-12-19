// Why Code: reads the form answer from either shape and turns "no answer" into expired, never into approval.
// n8n Code node: "Normalize Decision"   (YT · Autopilot)
//
// Adapted from GymRamp. The Wait node resumes with the form fields at the top level (keys
// are the field LABELS); send-and-wait would nest them under `data`, so both are read. A
// wait that reaches its 6-day limit resumes with the item it was given — no Decision
// field — and that is recorded as 'expired'.

const item = $input.first().json || {};
const data = item.data && typeof item.data === 'object' ? item.data : item;
const pick = (name) => {
  const key = Object.keys(data).find((k) => k.toLowerCase().trim() === name);
  return key ? data[key] : undefined;
};

const raw = String(pick('decision') || '').toLowerCase();
const decision = raw.startsWith('approve') ? 'approve' : raw.startsWith('request') ? 'changes' : raw.startsWith('regenerate') ? 'regenerate' : 'expired';

return [{
  json: {
    decision,
    comments: String(pick('comments') || '').trim() || null,
    status: { approve: 'approved', changes: 'changes_requested', regenerate: 'rendering', expired: 'expired' }[decision],
  },
  pairedItem: { item: 0 },
}];
