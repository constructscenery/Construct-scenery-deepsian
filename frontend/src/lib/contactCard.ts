// Construct Scenery contact card — same details as public/construct_scenery_contact.vcf (keep the two in step).
export const CONTACT_CARD = {
  name: 'TheOffice @ Construct Scenery',
  company: 'Construct Scenery Limited',
  emails: [
    { label: 'The Office', address: 'theoffice@constructscenery.co.uk' },
    { label: 'Warren', address: 'warren@constructscenery.co.uk' },
    { label: 'Sian', address: 'sian@constructscenery.co.uk' },
  ],
  address: ['Unit 4c Canal Wharf, Station Road', 'Langley', 'SL3 6EG', 'United Kingdom'],
  website: 'https://www.constructscenery.co.uk',
  vcardPath: '/construct_scenery_contact.vcf',
  logoPath: '/construct_scene_theoffice_final_lozenge.png',
  pagePath: '/public/contact',
} as const;

/**
 * Outlook signature: the TheOffice / skull logo, linked to the downloadable contact card (vCard).
 * Same markup the app adds to its own emails (backend/services/emailSignature.js). `origin` must be the
 * public https address of the app, e.g. https://database.constructscenery.co.uk.
 */
export const outlookSignatureHtml = (origin: string) =>
  '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="padding:0;">'
  + `<a href="${origin}${CONTACT_CARD.vcardPath}" title="Save Construct Scenery contact details" style="text-decoration:none;border:0;display:inline-block;">`
  + `<img src="${origin}${CONTACT_CARD.logoPath}" width="220" height="55" alt="Construct Scene | TheOffice — click to save contact details" style="display:block;width:220px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />`
  + '</a></td></tr></table>';
