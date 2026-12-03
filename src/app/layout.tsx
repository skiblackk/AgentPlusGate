import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'AgentPlus Gate — Connect to home. From anywhere.',
    template: '%s · AgentPlus Gate',
  },
  description:
    'Securely reach your authorised home network and route your internet through your home connection from anywhere in the world. Built by AgentPlus.',
  applicationName: 'AgentPlus Gate',
  keywords: ['remote access', 'home network', 'WireGuard', 'VPN', 'AgentPlus'],
  authors: [{ name: 'AgentPlus' }],
  openGraph: {
    title: 'AgentPlus Gate',
    description: 'Connect to home. From anywhere.',
    siteName: 'AgentPlus Gate',
    type: 'website',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#050B18',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
