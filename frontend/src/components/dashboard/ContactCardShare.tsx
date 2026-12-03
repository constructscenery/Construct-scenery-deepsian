'use client';

import { useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { Check, Copy, Download, ExternalLink, Mail } from 'lucide-react';
import { CONTACT_CARD, outlookSignatureHtml } from '@/lib/contactCard';

const noopSubscribe = () => () => {};

/** Dashboard strip: copy the public contact-card link (/public/contact) to share with anyone. */
export default function ContactCardShare() {
  const [copied, setCopied] = useState(false);
  const [sigCopied, setSigCopied] = useState(false);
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

  // Outlook: copy the clickable logo as rich content, then paste it into the signature box.
  async function copySignature() {
    setError('');
    const html = outlookSignatureHtml(origin);
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([`${origin}${CONTACT_CARD.vcardPath}`], { type: 'text/plain' }),
      })]);
      setSigCopied(true);
      setTimeout(() => setSigCopied(false), 2500);
    } catch {
      setError('Copy failed in this browser — use "Download .html", open it and copy the logo from there.');
    }
  }

  function downloadSignature() {
    const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Construct Scenery Outlook signature</title></head><body style="margin:0;padding:16px;background:#ffffff;">${outlookSignatureHtml(origin)}</body></html>`;
    const href = URL.createObjectURL(new Blob([page], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = 'construct_scenery_outlook_signature.html';
    a.click();
    URL.revokeObjectURL(href);
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-5 py-4 space-y-3">
    <div className="flex flex-col md:flex-row md:items-center gap-4">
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
    <div className="flex flex-col md:flex-row md:items-center gap-2 md:gap-3 pt-3 border-t border-slate-100">
      <p className="flex-1 text-xs text-slate-500">
        <Mail size={12} className="inline -mt-0.5 mr-1" />
        <span className="font-medium text-slate-700">Outlook signature:</span> copy the logo, then paste it into Outlook → Settings → Signatures. Clicking it in an email downloads our contact card.
      </p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={copySignature} disabled={!origin} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2 whitespace-nowrap disabled:opacity-50">
          {sigCopied ? <Check size={14} /> : <Copy size={14} />} {sigCopied ? 'Signature copied' : 'Copy signature'}
        </button>
        <button type="button" onClick={downloadSignature} disabled={!origin} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-2 whitespace-nowrap disabled:opacity-50">
          <Download size={14} /> Download .html
        </button>
      </div>
    </div>
    </div>
  );
}
