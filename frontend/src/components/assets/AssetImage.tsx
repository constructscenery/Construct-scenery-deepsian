'use client';

import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { assetsPlantApi } from '@/lib/api';

/** Authenticated thumbnail (the image endpoint needs the bearer token, so <img src> can't load it directly). */
export default function AssetImage({ assetId, hasImage, size = 40, onClick }: { assetId: string; hasImage?: boolean; size?: number; onClick?: () => void }) {
  const [state, setState] = useState<{ id: string; url: string | null; failed: boolean } | null>(null);

  useEffect(() => {
    if (!hasImage) return;
    let url: string | null = null;
    let active = true;
    assetsPlantApi.image(assetId)
      .then(blob => { url = URL.createObjectURL(blob); if (active) setState({ id: assetId, url, failed: false }); })
      .catch(() => { if (active) setState({ id: assetId, url: null, failed: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [assetId, hasImage]);

  const box = { width: size, height: size };
  const current = state?.id === assetId ? state : null;
  if (!hasImage || current?.failed) {
    return <div style={box} className="rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-300" title="No image"><ImageOff size={Math.round(size / 2.5)} /></div>;
  }
  if (!current?.url) return <div style={box} className="rounded-lg bg-slate-100 animate-pulse" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- blob: URL from an authenticated fetch; next/image can't optimise it
    <img src={current.url} alt="Asset" style={box} onClick={onClick}
      className={`rounded-lg object-cover border border-slate-200 ${onClick ? 'cursor-zoom-in' : ''}`} />
  );
}
