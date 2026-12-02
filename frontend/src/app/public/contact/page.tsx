'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Download, Globe, Mail, MapPin, Share2 } from 'lucide-react';
import { CONTACT_CARD as C } from '@/lib/contactCard';

/** Public contact card (no login). The MD copies this link from the Dashboard and shares it with anyone. */
export default function PublicContactPage() {
  const [note, setNote] = useState('');

  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: C.name, url });
      } else {
        await navigator.clipboard.writeText(url);
        setNote('Link copied');
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setNote('Unable to share — copy the address from your browser.');
    }
  }

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(C.address.join(', '))}`;

  return <main className="min-h-screen bg-slate-50 p-4 md:p-8 flex items-start md:items-center justify-center">
    <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="p-6 md:p-8 border-b border-slate-100">
        <a href={C.vcardPath} download title="Save contact details">
          <Image src={C.logoPath} alt="Construct Scene | TheOffice" width={1080} height={270} priority unoptimized className="w-full h-auto" />
        </a>
        <h1 className="text-xl font-semibold text-slate-900 mt-6">{C.name}</h1>
        <p className="text-sm text-slate-500">{C.company}</p>
      </div>

      <ul className="divide-y divide-slate-100 text-sm">
        {C.emails.map(e => (
          <li key={e.address}>
            <a href={`mailto:${e.address}`} className="flex items-center gap-3 px-6 md:px-8 py-3.5 hover:bg-slate-50 transition-colors">
              <Mail size={16} className="text-slate-400 flex-shrink-0" />
              <span className="min-w-0">
                <span className="block text-slate-900 break-all">{e.address}</span>
                <span className="block text-xs text-slate-400">{e.label}</span>
              </span>
            </a>
          </li>
        ))}
        <li>
          <a href={mapsUrl} target="_blank" rel="noreferrer" className="flex items-start gap-3 px-6 md:px-8 py-3.5 hover:bg-slate-50 transition-colors">
            <MapPin size={16} className="text-slate-400 flex-shrink-0 mt-0.5" />
            <span className="text-slate-900">{C.address.map(line => <span key={line} className="block">{line}</span>)}</span>
          </a>
        </li>
        <li>
          <a href={C.website} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-6 md:px-8 py-3.5 hover:bg-slate-50 transition-colors">
            <Globe size={16} className="text-slate-400 flex-shrink-0" />
            <span className="text-slate-900">{C.website.replace(/^https?:\/\//, '')}</span>
          </a>
        </li>
      </ul>

      <div className="p-6 md:p-8 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row gap-3">
        <a href={C.vcardPath} download className="flex-1 inline-flex items-center justify-center gap-2 bg-slate-900 text-white text-sm font-medium rounded-lg px-4 py-2.5 hover:bg-slate-700 transition-colors">
          <Download size={16} /> Save contact
        </a>
        <button type="button" onClick={share} className="flex-1 inline-flex items-center justify-center gap-2 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-lg px-4 py-2.5 hover:bg-slate-100 transition-colors">
          <Share2 size={16} /> Share
        </button>
      </div>
      {note && <p role="status" className="px-6 md:px-8 pb-4 -mt-2 bg-slate-50 text-xs text-slate-500 text-center">{note}</p>}
    </div>
  </main>;
}
