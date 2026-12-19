// Why Code: shared email kit, prepended to every node that writes an email — one look, deterministic HTML, no external images.
// email-kit.js — inline styles, nested tables, a centred 640px card (the GymRamp kit's
// approach, in the radiography colours). Everything interpolated is escaped.

const KIT = { navy: '#0B1F33', accent: '#0B6E6E', soft: '#D7F2F1', text: '#1B2733', muted: '#5B6673', rule: '#E4E8EE', page: '#F2F4F7', warn: '#B26A00', bad: '#B3261E' };
const FONT = "font-family:Helvetica,Arial,sans-serif;";
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const para = (t, style = '') => '<p style="' + FONT + 'margin:0 0 12px;color:' + KIT.text + ';font-size:15px;line-height:1.5;' + style + '">' + t + '</p>';
const heading = (t) => '<h2 style="' + FONT + 'margin:24px 0 8px;color:' + KIT.navy + ';font-size:17px;">' + esc(t) + '</h2>';
const list = (items) => items.length
  ? '<ul style="' + FONT + 'margin:0 0 12px;padding-left:20px;color:' + KIT.text + ';font-size:14px;line-height:1.5;">' + items.map((i) => '<li style="margin:0 0 6px;">' + i + '</li>').join('') + '</ul>'
  : para('None.', 'color:' + KIT.muted + ';');
const button = (href, label) => '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;"><tr><td style="background:' + KIT.accent +
  ';border-radius:6px;"><a href="' + esc(href) + '" style="' + FONT + 'display:inline-block;padding:12px 22px;color:#FFFFFF;font-weight:bold;text-decoration:none;font-size:15px;">' + esc(label) + '</a></td></tr></table>';
const banner = (t, colour) => '<div style="' + FONT + 'background:' + colour + ';color:#FFFFFF;padding:10px 14px;border-radius:6px;margin:0 0 16px;font-size:14px;font-weight:bold;">' + esc(t) + '</div>';

function page(title, body) {
  return '<!doctype html><html><body style="margin:0;padding:0;background:' + KIT.page + ';">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + KIT.page + ';"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#FFFFFF;border-radius:10px;border:1px solid ' + KIT.rule + ';">' +
    '<tr><td style="background:' + KIT.navy + ';padding:18px 24px;border-radius:10px 10px 0 0;"><div style="' + FONT + 'color:#7FE0DD;font-size:12px;letter-spacing:1px;font-weight:bold;">AI × RADIOGRAPHY · YT AUTOPILOT</div>' +
    '<div style="' + FONT + 'color:#FFFFFF;font-size:20px;font-weight:bold;margin-top:6px;">' + esc(title) + '</div></td></tr>' +
    '<tr><td style="padding:20px 24px;">' + body + '</td></tr></table></td></tr></table></body></html>';
}
