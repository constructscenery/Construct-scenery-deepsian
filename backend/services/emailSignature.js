/**
 * Construct Scenery email signature — Warren's clickable logo (construct_scenery_outlook_signature.html).
 *
 * Added to every outbound email at the two send points (config/email.js and services/emailing/sesSender.js),
 * so templates don't need to change. The logo is linked to the contact card (vCard); both files are served
 * publicly by the frontend from /public:
 *   <FRONTEND_URL>/construct_scene_theoffice_final_lozenge.png
 *   <FRONTEND_URL>/construct_scenery_contact.vcf
 * The shareable contact page is <FRONTEND_URL>/public/contact.
 */
const DEFAULT_APP_URL = 'https://database.constructscenery.co.uk';
const MARKER = 'data-cs-signature';
// Signature-sized (the image is 1080×270, so it stays sharp on high-DPI screens).
const LOGO_WIDTH = 220;
const LOGO_HEIGHT = 55;

const appUrl = () => (process.env.FRONTEND_URL || DEFAULT_APP_URL).trim().replace(/\/+$/, '');
const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const contactCardUrl = () => `${appUrl()}/construct_scenery_contact.vcf`;
const logoUrl        = () => `${appUrl()}/construct_scene_theoffice_final_lozenge.png`;
const contactPageUrl = () => `${appUrl()}/public/contact`;

// Centred to the same 620px column the templates use, so it sits under the email body.
const signatureHtml = () => `
<div ${MARKER}="1" style="max-width:620px;margin:24px auto 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="padding:0;">
<a href="${escAttr(contactCardUrl())}" title="Save Construct Scenery contact details" style="text-decoration:none;border:0;display:inline-block;">
<img src="${escAttr(logoUrl())}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="Construct Scene | TheOffice — click to save contact details" style="display:block;width:${LOGO_WIDTH}px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
</a></td></tr></table>
</div>`;

const signatureText = () => `\n\n--\nTheOffice @ Construct Scenery\nSave our contact details: ${contactCardUrl()}`;

/** HTML body with the signature at the bottom (before </body> when the body is a full document). Idempotent. */
const withSignatureHtml = (html) => {
  if (typeof html !== 'string' || !html.trim() || html.includes(MARKER)) return html;
  const sig = signatureHtml();
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at === -1 ? html + sig : html.slice(0, at) + sig + html.slice(at);
};

/** Plain-text body with a signature line. Idempotent; leaves an empty text part empty. */
const withSignatureText = (text) => {
  if (typeof text !== 'string' || !text.trim() || text.includes(contactCardUrl())) return text;
  return text.replace(/\s+$/, '') + signatureText();
};

module.exports = { withSignatureHtml, withSignatureText, signatureHtml, contactCardUrl, logoUrl, contactPageUrl, MARKER };
