import type { MetadataRoute } from 'next';

/**
 * V0.8 PWA addendum: install TheOffice from Chrome ("Install app") as a standalone app.
 * No service worker on purpose — nothing (financial data, API responses or app code) is cached
 * for offline use, so every launch is live data and the latest release.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'TheOffice',
    short_name: 'TheOffice',
    description: 'Construct Scenery — TheOffice',
    start_url: '/dashboard',   // logged-out users go to sign-in first; HOD logins land on Attendance
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#F8F4EF',
    theme_color: '#302824',
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
