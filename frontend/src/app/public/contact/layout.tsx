import type { Metadata } from 'next';
import { CONTACT_CARD } from '@/lib/contactCard';

// Link previews (WhatsApp, iMessage, Outlook) when the MD shares /public/contact.
export const metadata: Metadata = {
  metadataBase: new URL('https://database.constructscenery.co.uk'),
  title: CONTACT_CARD.name,
  description: `${CONTACT_CARD.company} — save our contact details.`,
  openGraph: {
    title: CONTACT_CARD.name,
    description: `${CONTACT_CARD.company} — save our contact details.`,
    images: [{ url: CONTACT_CARD.logoPath, width: 1080, height: 270, alt: 'Construct Scene | TheOffice' }],
  },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return children;
}
