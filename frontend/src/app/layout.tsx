import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import { UIPreferencesProvider } from "@/contexts/UIPreferencesContext";
import AppShell from "@/components/AppShell";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "Construct Scenery Database",
  description: "Construct Scenery Database management platform",
  applicationName: "TheOffice",
  icons: {
    icon: "/theoffice_logo_square.png",
    apple: "/theoffice_apple_icon.png",
  },
  // Installed as an app (see manifest.ts): name under the icon on iOS too.
  appleWebApp: { capable: true, title: "TheOffice", statusBarStyle: "default" },
};

// Status bar / title bar colour of the installed app (espresso navigation colour).
export const viewport: Viewport = {
  themeColor: "#302824",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} h-full antialiased`}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var migrated = localStorage.getItem('cs_ui_v2');
                if (!migrated) {
                  localStorage.removeItem('cs_theme');
                  localStorage.removeItem('cs_sidebar_icons');
                  localStorage.setItem('cs_ui_v2', 'true');
                }
                var theme = localStorage.getItem('cs_theme');
                if (theme === 'light') {
                  document.documentElement.classList.remove('dark');
                  document.documentElement.setAttribute('data-cms-theme', 'day');
                  document.documentElement.style.colorScheme = 'light';
                } else {
                  document.documentElement.classList.add('dark');
                  document.documentElement.removeAttribute('data-cms-theme');
                  document.documentElement.style.colorScheme = 'dark';
                }
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className="h-full bg-slate-50 text-slate-900 font-sans transition-colors duration-150">
        <AuthProvider>
          <UIPreferencesProvider>
            <AppShell>{children}</AppShell>
          </UIPreferencesProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
