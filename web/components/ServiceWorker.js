'use client';

import { useEffect } from 'react';

/** Registers the PWA service worker (offline scorecard + wicket push). Production builds only. */
export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('SW registration failed', err));
  }, []);
  return null;
}
