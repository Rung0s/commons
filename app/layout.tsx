import type { Metadata, Viewport } from 'next';
import { Big_Shoulders, Schibsted_Grotesk } from 'next/font/google';
import { SW } from '@/components/SW';
import './globals.css';

const display = Big_Shoulders({ subsets: ['latin'], weight: ['700', '800', '900'], variable: '--font-display', display: 'swap' });
const body = Schibsted_Grotesk({ subsets: ['latin'], variable: '--font-body', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'COMMONS · who has the room', template: '%s · COMMONS' },
  description: 'Book the dorm Cinema, TV, Blue room, Piano, Table Tennis and Table Football in seconds.',
  manifest: '/manifest.webmanifest',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'COMMONS', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { themeColor: '#f1ede3', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`} data-offline="false">
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-lg focus:bg-text focus:px-4 focus:py-2 focus:text-bg">Skip to content</a>
        {children}
        <SW />
      </body>
    </html>
  );
}
