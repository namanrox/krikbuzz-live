'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from './AuthProvider';

const CONN = {
  live: { label: 'Live', className: 'conn-live' },
  connecting: { label: 'Connecting…', className: 'conn-wait' },
  reconnecting: { label: 'Reconnecting…', className: 'conn-wait' },
  offline: { label: 'Offline', className: 'conn-off' },
};

export default function TopBar({ conn }) {
  const { user, signOut, ready } = useAuth();
  const pathname = usePathname();
  const c = conn && CONN[conn];
  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="Krikbuzz Live home">
        🏏 <span>Krikbuzz</span>
        <span className="brand-live">LIVE</span>
      </Link>
      <div className="topbar-right">
        {c && (
          <span className={`conn ${c.className}`} role="status" aria-live="polite">
            <span className="conn-dot" aria-hidden="true" />
            {c.label}
          </span>
        )}
        {ready &&
          (user ? (
            <span className="user">
              <span className="user-name" title={user.email}>
                {user.name}
                {user.role === 'admin' && <span className="pill">admin</span>}
              </span>
              <button type="button" className="btn btn-ghost small" onClick={signOut}>
                Log out
              </button>
            </span>
          ) : (
            <Link className="btn btn-ghost small" href={`/login/?next=${encodeURIComponent(pathname || '/')}`}>
              Log in
            </Link>
          ))}
      </div>
    </header>
  );
}
