import './globals.css';
import { AuthProvider } from '@/components/AuthProvider';
import ServiceWorker from '@/components/ServiceWorker';

export const metadata = {
  title: 'Krikbuzz Live · real-time match centre',
  description: 'Ball-by-ball live cricket with AI commentary, predictions, fan chat and Ask the match.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  appleWebApp: { capable: true, title: 'Krikbuzz', statusBarStyle: 'black-translucent' },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0b1f17',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <AuthProvider>{children}</AuthProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
