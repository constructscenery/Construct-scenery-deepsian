'use client';

import { useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { CONTACT_CARD } from '@/lib/contactCard';

const noopSubscribe = () => () => {};

/** Dashboard strip: copy the public contact-card link (/public/contact) to share with anyone. */
export default function ContactCardShare() {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  // Full link for the domain the app is on (hydration-safe: '' on the server).
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => '');
  const url = `${origin}${CONTACT_CARD.pagePath}`;

  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy failed — select the link and copy it.');
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-5 py-4 flex flex-col md:flex-row md:items-center gap-4">
      <Image src={CONTACT_CARD.logoPath} alt="" aria-hidden="true" width={160} height={40} unoptimized className="h-10 w-auto self-start md:self-auto" />
      <div className="flex-1 min-w-0">
        <h2 className="text-slate-900 font-semibold text-sm">Contact card</h2>
        <p className="text-slate-400 text-xs mt-0.5">Share this link with anyone. It opens our details and saves them to their phone in one tap. No login needed.</p>
        {error && <p role="alert" className="text-red-600 text-xs mt-1">{error}</p>}
      </div>
      <div className="flex items-center gap-2 min-w-0">
        <input
          readOnly
          value={url}
          onFocus={e => e.currentTarget.select()}
          aria-label="Contact card link"
          className="min-w-0 w-full md:w-72 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
        />
        <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-700 rounded-lg px-3 py-2 whitespace-nowrap transition-colors">
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}
        </button>
        <a href={CONTACT_CARD.pagePath} target="_blank" rel="noreferrer" title="Open the contact page" className="inline-flex items-center justify-center text-slate-500 hover:text-slate-800 border border-slate-200 rounded-lg p-2">
          <ExternalLink size={14} />
        </a>
      </div>
    </div>
  );
}
