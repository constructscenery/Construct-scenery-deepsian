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
