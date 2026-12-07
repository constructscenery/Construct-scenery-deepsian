'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Sidebar from './Sidebar';
import BottomNav from './BottomNav';
import { useAuth } from '@/contexts/AuthContext';
import { useUIPreferences } from '@/contexts/UIPreferencesContext';

const AUTH_PATHS = ['/login', '/forgot-password', '/verify-otp', '/reset-password'];
const PUBLIC_PORTAL_PATHS = ['/crew-registration', '/public/safety-health', '/public/contact', '/crew-portal'];

// Land on Dashboard for all authenticated roles; HODs only ever use the attendance screen.
const HOD_HOME = '/attendance';
const homeRouteFor = (role: string) => (role === 'hod' ? HOD_HOME : '/dashboard'); // UserRole.HOD

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname  = usePathname();
  const router    = useRouter();
  const { user, loading } = useAuth();
  const { flap1Open, flap2Open } = useUIPreferences();

  const isAuthPage = AUTH_PATHS.some((p) => pathname.startsWith(p));
  const isPublicPortal = PUBLIC_PORTAL_PATHS.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (loading) return;
    if (isPublicPortal) return;
    if (!isAuthPage && !user) router.replace('/login');
    if (isAuthPage && user)   router.replace(homeRouteFor(user.role));
    // HOD logins are locked to the attendance screen (the API refuses everything else anyway).
    if (!isAuthPage && user?.role === 'hod' && !pathname.startsWith(HOD_HOME)) router.replace(HOD_HOME);
  }, [loading, user, isAuthPage, isPublicPortal, router, pathname]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (isPublicPortal) {
    return (
      <div className="min-h-screen bg-slate-50">
        {children}
      </div>
    );
  }

  if (isAuthPage) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        {children}
      </div>
    );
  }

  if (!user) return null;

  // HOD tablet: full screen, no sidebar/bottom nav — the attendance page brings its own header + logout.
  if (user.role === 'hod') {
    return pathname.startsWith(HOD_HOME) ? <div className="min-h-screen bg-slate-50">{children}</div> : null;
  }

  // Responsive padding classes depending on flap 1 & flap 2 state
  const desktopPadding = flap1Open
    ? flap2Open
      ? 'md:pl-[292px]'
      : 'md:pl-[68px]'
    : 'md:pl-0';

  return (
    <>
      {/* Desktop two-flap sidebar — hidden on mobile */}
      <Sidebar />

      {/* Main content: dynamic left padding for two-flap sidebar */}
      <div className={`${desktopPadding} min-h-screen flex flex-col pb-16 md:pb-0 transition-all duration-300 ease-in-out`}>
        {children}
      </div>

      {/* Mobile bottom nav — hidden on desktop */}
      <BottomNav />
    </>
  );
}
