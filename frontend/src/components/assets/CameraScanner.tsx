'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

// Chrome on Android (the Galaxy Tab) ships the Barcode Detection API; it isn't in TypeScript's DOM lib yet.
type DetectedBarcode = { rawValue: string };
type BarcodeDetectorLike = { detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]> };
type BarcodeDetectorCtor = { new (opts?: { formats?: string[] }): BarcodeDetectorLike; getSupportedFormats?: () => Promise<string[]> };
const getDetector = (): BarcodeDetectorCtor | null =>
  (typeof window !== 'undefined' && (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector) || null;

export const cameraScanSupported = () => !!getDetector() && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

const WANTED = ['code_128', 'qr_code', 'data_matrix', 'code_39', 'ean_13', 'ean_8', 'upc_a'];

/** Rear-camera scanning. Calls onCode once with the first barcode it reads, then stops the camera. */
export default function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(() => (getDetector() ? '' : 'This browser cannot scan with the camera. Use the scanner or type the code.'));

  useEffect(() => {
    const Detector = getDetector();
    if (!Detector) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    (async () => {
      try {
        const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : WANTED;
        const detector = new Detector({ formats: WANTED.filter(f => supported.includes(f)) });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const tick = async () => {
          if (stopped || !videoRef.current) return;
          try {
            const found = await detector.detect(videoRef.current);
            const code = found.find(b => b.rawValue?.trim())?.rawValue.trim();
            if (code) { stopped = true; onCode(code); return; }
          } catch { /* frame not ready */ }
          timer = setTimeout(tick, 250);
        };
        tick();
      } catch {
        setError('Camera not available. Allow camera access, or use the scanner / type the code.');
      }
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach(t => t.stop());
    };
  }, [onCode]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex flex-col items-center justify-center p-4" role="dialog" aria-label="Camera scanner">
      <button type="button" onClick={onClose} aria-label="Close camera" className="absolute top-4 right-4 w-12 h-12 rounded-full bg-white/90 flex items-center justify-center"><X size={22} /></button>
      {error
        ? <p role="alert" className="bg-white rounded-xl px-5 py-4 text-slate-800 max-w-md text-center">{error}</p>
        : <>
            <video ref={videoRef} playsInline muted className="max-w-full max-h-[70vh] rounded-xl border-4 border-white/70" />
            <p className="text-white mt-3 text-lg">Point the camera at the barcode</p>
          </>}
    </div>
  );
}
