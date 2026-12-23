import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { OPS_COOKIE, verifySession } from '@/lib/auth';
import { LogoutButton } from '@/components/LogoutButton';
import { NavLinks } from '@/components/NavLinks';

export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const session = verifySession(store.get(OPS_COOKIE)?.value);
  if (!session) redirect('/login');
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/ops" className="logo">
            <span className="logo-mark">DN</span>
            Dellivery NDR Rescue
          </Link>
          <nav className="nav-links">
            <NavLinks />
            <a href="/chat" target="_blank" rel="noreferrer">
              Customer chat ↗
            </a>
          </nav>
          <div className="topbar-right">
            <span className="user-label">{session.username}</span>
            <LogoutButton />
          </div>
        </div>
      </header>
      {children}
    </>
  );
}
