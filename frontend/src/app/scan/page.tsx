'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** The scanner now lives in Assets & Hire → Scanner. Kept so tablet bookmarks / home-screen icons for /scan still work. */
export default function ScanRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace('/assets-hire?tab=scanner'); }, [router]);
  return null;
}
