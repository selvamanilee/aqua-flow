import '@aquaflow/ui/theme.css';
import { themeScript } from '@aquaflow/ui/server';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Providers } from './shell';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'), title: { default: 'AquaFlow, drinking water at your door', template: '%s, AquaFlow' },
  description: 'Order 20 litre jars, bottled water and purifier care from businesses that deliver to your PIN code.', applicationName: 'AquaFlow', appleWebApp: { capable: true, title: 'AquaFlow', statusBarStyle: 'default' },
  openGraph: { siteName: 'AquaFlow', type: 'website', locale: 'en_IN' }, icons: { icon: '/icon.svg', apple: '/icon-192.png' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ffffff' }, { media: '(prefers-color-scheme: dark)', color: '#10282e' }] };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><Providers>{children}</Providers></body></html>;
}
