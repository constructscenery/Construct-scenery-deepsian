'use client';

import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Loader2, Mail, Paperclip, Search, X } from 'lucide-react';
import { safetyHealthApi, type SafetyHealthDocument, type SafetyHealthDocumentType } from '@/lib/api';

const TYPE_LABELS: Record<SafetyHealthDocumentType, string> = {
  risk_template: 'Risk Assessment Template',
  risk_assessment: 'Filled Risk Assessments',
  coshh: 'COSHH Certificates',
  insurance: 'Insurance Certificates',
};
const TYPE_ORDER: SafetyHealthDocumentType[] = ['risk_assessment', 'insurance', 'coshh', 'risk_template'];
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const ACCEPT = '.pdf,.doc,.docx,.jpg,.jpeg,.png';

const fmtSize = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

interface Props {
  senderName?: string;
  onClose: () => void;
}

/** Email a package of H&S documents (from the library and/or attached from this computer) to anyone. */
export default function EmailDocumentsModal({ senderName, onClose }: Props) {
  const [docs, setDocs] = useState<SafetyHealthDocument[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [filter, setFilter] = useState('');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('Health & Safety documents — Construct Scenery Limited');
  const [message, setMessage] = useState(
    `Hello,\n\nPlease find attached our Health & Safety documents.\n\nKind regards,\n${senderName ?? ''}\nConstruct Scenery Limited`.replace('\n\nConstruct', '\nConstruct'),
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState<string[] | null>(null);

  useEffect(() => {
    safetyHealthApi.list()
      .then(setDocs)
      .catch(err => setLoadError(err instanceof Error ? err.message : 'Unable to load documents'));
  }, []);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (docs ?? []).filter(d => !q || [d.file_name, d.location ?? '', d.production_name ?? '', ...d.tags].some(v => v.toLowerCase().includes(q)));
  }, [docs, filter]);

  const totalBytes = (docs ?? []).filter(d => selected.includes(d.id)).reduce((s, d) => s + Number(d.file_size || 0), 0)
    + files.reduce((s, f) => s + f.size, 0);
  const attachmentCount = selected.length + files.length;
  const tooBig = totalBytes > MAX_TOTAL_BYTES;
  const canSend = !sending && to.trim() !== '' && subject.trim() !== '' && attachmentCount > 0 && !tooBig;

  const toggle = (id: string) => setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));

  async function send() {
    setSending(true);
    setError('');
    const fd = new FormData();
    fd.append('to', to);
    if (cc.trim()) fd.append('cc', cc);
    fd.append('subject', subject);
    fd.append('message', message);
    fd.append('document_ids', JSON.stringify(selected));
    files.forEach(f => fd.append('files', f));
    try {
      const result = await safetyHealthApi.email(fd);
      setSentTo(result.recipients);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The email could not be sent');
    } finally {
      setSending(false);
    }
  }

  const inp = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500';
  const lbl = 'block text-xs font-medium text-slate-600 mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={() => !sending && onClose()} />
      <div role="dialog" aria-modal="true" aria-label="Email Health & Safety documents" className="relative bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[92dvh] flex flex-col">
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="font-semibold text-slate-800 flex items-center gap-2"><Mail size={16} /> Email documents</h2>
            <p className="text-xs text-slate-500 mt-1">Send a package of H&amp;S documents, e.g. a filled Safety Management Plan and the insurer&apos;s TWIMC letter. Replies come to your own email address.</p>
          </div>
          <button onClick={onClose} disabled={sending} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X size={18} /></button>
        </div>

        {sentTo ? (
          <div className="p-8 text-center space-y-3">
            <CheckCircle2 size={36} className="mx-auto text-emerald-600" />
            <p className="text-slate-800 font-medium">Email sent</p>
            <p className="text-sm text-slate-500 break-words">To {sentTo.join(', ')}</p>
            <button onClick={onClose} className="mt-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm">Done</button>
          </div>
        ) : (
          <>
            <div className="px-6 py-4 space-y-4 overflow-y-auto">
              {error && <p role="alert" className="text-red-600 text-sm bg-red-50 rounded-lg px-3 py-2">{error}</p>}
              <div>
                <label className={lbl} htmlFor="hs-to">To *</label>
                <input id="hs-to" className={inp} placeholder="name@company.com, another@company.com" value={to} onChange={e => setTo(e.target.value)} />
              </div>
              <div>
                <label className={lbl} htmlFor="hs-cc">CC</label>
                <input id="hs-cc" className={inp} placeholder="Optional" value={cc} onChange={e => setCc(e.target.value)} />
              </div>
              <div>
                <label className={lbl} htmlFor="hs-subject">Subject *</label>
                <input id="hs-subject" className={inp} maxLength={200} value={subject} onChange={e => setSubject(e.target.value)} />
              </div>
              <div>
                <label className={lbl} htmlFor="hs-message">Message</label>
                <textarea id="hs-message" className={inp + ' min-h-32'} value={message} onChange={e => setMessage(e.target.value)} />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className={lbl + ' mb-0'}>Documents from Health &amp; Safety</span>
                  <span className="text-xs text-slate-400">{selected.length} selected</span>
                </div>
                <div className="flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-1.5 mb-2">
                  <Search size={13} className="text-slate-400" />
                  <input className="flex-1 text-sm outline-none bg-transparent" placeholder="Search documents" value={filter} onChange={e => setFilter(e.target.value)} />
                </div>
                <div className="border border-slate-200 rounded-lg max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {loadError && <p className="px-3 py-4 text-sm text-red-600">{loadError}</p>}
                  {!docs && !loadError && <p className="px-3 py-4 text-sm text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</p>}
                  {docs && visible.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">No documents found.</p>}
                  {TYPE_ORDER.map(type => {
                    const group = visible.filter(d => d.document_type === type);
                    if (!group.length) return null;
                    return (
                      <div key={type}>
                        <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 bg-slate-50">{TYPE_LABELS[type]}</p>
                        {group.map(d => (
                          <label key={d.id} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" className="w-4 h-4" checked={selected.includes(d.id)} onChange={() => toggle(d.id)} />
                            <FileText size={14} className="text-slate-400 flex-shrink-0" />
                            <span className="flex-1 min-w-0 truncate text-slate-800">{d.file_name}</span>
                            {d.status === 'pending_alteration' && <span className="text-[11px] text-amber-700">pending alteration</span>}
                            <span className="text-xs text-slate-400 whitespace-nowrap">{d.file_size ? fmtSize(Number(d.file_size)) : ''}</span>
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className={lbl}>Attach from your computer <span className="text-slate-400">(PDF, Word, JPG, PNG — not saved in TheOffice)</span></span>
                <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-200 rounded-lg p-3 cursor-pointer hover:border-blue-400 text-sm text-slate-500">
                  <Paperclip size={14} /> Choose files
                  <input
                    type="file" multiple accept={ACCEPT} className="hidden"
                    onChange={e => { const chosen = Array.from(e.target.files ?? []); setFiles(f => [...f, ...chosen].slice(0, 10)); e.target.value = ''; }}
                  />
                </label>
                {files.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {files.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm text-slate-700">
                        <Paperclip size={13} className="text-slate-400" />
                        <span className="flex-1 min-w-0 truncate">{f.name}</span>
                        <span className="text-xs text-slate-400">{fmtSize(f.size)}</span>
                        <button type="button" onClick={() => setFiles(list => list.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600" aria-label={`Remove ${f.name}`}><X size={13} /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-100">
              <p className={`text-xs ${tooBig ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
                {attachmentCount} attachment{attachmentCount === 1 ? '' : 's'} · {fmtSize(totalBytes)}{tooBig ? ' — over the 20 MB limit' : ' of 20 MB'}
              </p>
              <div className="flex gap-2">
                <button onClick={onClose} disabled={sending} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
                <button onClick={send} disabled={!canSend} className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50">
                  {sending ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />} {sending ? 'Sending…' : 'Send email'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
