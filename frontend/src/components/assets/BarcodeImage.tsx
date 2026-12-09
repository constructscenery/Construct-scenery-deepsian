'use client';

import { useMemo, useRef, useState } from 'react';
import { X, Printer, Download } from 'lucide-react';
import { code128Modules } from '@/lib/code128';

const QUIET = 10; // quiet zone each side, in modules (scanner needs ≥10)

/** Scannable Code 128 image of `value`. Black bars on white, whatever the theme, so it scans from screen and paper. */
export function BarcodeSvg({ value, height = 40, moduleWidth = 1, showText = false, className, svgRef }: {
  value: string; height?: number; moduleWidth?: number; showText?: boolean; className?: string;
  svgRef?: React.Ref<SVGSVGElement>;
}) {
  const modules = useMemo(() => code128Modules(value.trim()), [value]);
  if (!modules) return <span className="text-xs text-amber-700" title="Only letters, numbers and ordinary symbols can be printed as a barcode">Can&apos;t draw this code</span>;
  const total = modules.reduce((s, m) => s + m, 0) + QUIET * 2;
  const textH = showText ? 14 : 0;
  const bars: { x: number; w: number }[] = [];
  let x = QUIET;
  modules.forEach((m, i) => { if (i % 2 === 0) bars.push({ x, w: m }); x += m; });
  return (
    <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`Barcode ${value.trim()}`}
      viewBox={`0 0 ${total} ${height + textH}`} width={total * moduleWidth} height={(height + textH) * moduleWidth}
      shapeRendering="crispEdges" className={className}>
      <rect width={total} height={height + textH} fill="#fff" />
      {bars.map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#000" />)}
      {showText && <text x={total / 2} y={height + 11} textAnchor="middle" fontFamily="monospace" fontSize="10" fill="#000">{value.trim()}</text>}
    </svg>
  );
}

/** Small clickable barcode for a table cell; opens the label to print or download. */
export function BarcodeCell({ value, title }: { value: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Show, print or download the barcode label"
        aria-label={`Barcode label ${value}`} className="inline-flex flex-col items-start gap-0.5 rounded hover:ring-2 hover:ring-blue-200 p-0.5">
        {/* Two whole pixels per bar, never scaled down, so it scans straight off any screen (1 px blurs on non-retina monitors). */}
        <BarcodeSvg value={value} height={22} moduleWidth={2} className="border border-slate-200 rounded-sm shrink-0" />
        <span className="font-mono text-xs text-slate-800">{value}</span>
      </button>
      {open && <BarcodeLabelModal value={value} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

const fileSafe = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_');

export function BarcodeLabelModal({ value, title, onClose }: { value: string; title: string; onClose: () => void }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [error, setError] = useState('');
  const markup = () => (svgRef.current ? new XMLSerializer().serializeToString(svgRef.current) : '');

  const print = () => {
    const html = `<!doctype html><html><head><title>${value}</title><style>@page{margin:8mm}body{margin:0;font-family:sans-serif;text-align:center}
      p{margin:4px 0;font-size:12px}svg{width:70mm;height:auto}</style></head><body>${markup()}<p>${title.replace(/[<>&]/g, '')}</p></body></html>`;
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed'; frame.style.width = '0'; frame.style.height = '0'; frame.style.border = '0';
    document.body.appendChild(frame);
    const doc = frame.contentWindow?.document;
    if (!doc) { setError('Printing is blocked in this browser'); frame.remove(); return; }
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 1000); }, 100);
  };

  const downloadPng = () => {
    const svg = svgRef.current; if (!svg) return;
    const scale = 4;
    const w = Number(svg.getAttribute('width')) * scale, h = Number(svg.getAttribute('height')) * scale;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      ctx.imageSmoothingEnabled = false; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(blob => {
        if (!blob) { setError('Could not create the image'); return; }
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Barcode_${fileSafe(value)}.png`;
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, 'image/png');
    };
    img.onerror = () => setError('Could not create the image');
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup())}`;
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-label="Barcode label" className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 bg-slate-50">
          <div className="min-w-0">
            <h2 className="text-slate-900 font-semibold">Barcode label</h2>
            <p className="text-slate-500 text-xs truncate">{title}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-200"><X size={18} /></button>
        </div>
        <div className="px-5 py-5 flex flex-col items-center gap-3">
          <div className="bg-white p-3 rounded border border-slate-200">
            <BarcodeSvg value={value} height={60} moduleWidth={2} showText svgRef={svgRef} className="max-w-full h-auto" />
          </div>
          <p className="text-xs text-slate-500 text-center">Code 128 — scan it with the Zebra or the camera on the Scanner page.</p>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={print} className="flex items-center gap-2 px-3 py-2 text-sm border border-slate-200 rounded-lg hover:bg-slate-50"><Printer size={14} /> Print label</button>
            <button type="button" onClick={downloadPng} className="flex items-center gap-2 px-3 py-2 text-sm border border-slate-200 rounded-lg hover:bg-slate-50"><Download size={14} /> Download PNG</button>
          </div>
        </div>
      </div>
    </div>
  );
}
