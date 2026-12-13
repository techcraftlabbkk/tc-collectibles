'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useBalance, useSession, useT } from './useStudio';

export default function StudioNav() {
  const { t, lang } = useT();
  const path = usePathname() ?? '';
  const { signedIn } = useSession();
  const { balance } = useBalance(signedIn);
  const base = `/${lang}/3d-studio`;
  const items = [
    { href: base, label: t('navShop'), match: (p: string) => p === base || p.startsWith(`${base}/product`) },
    { href: `${base}/print`, label: t('navPrint'), match: (p: string) => p.startsWith(`${base}/print`) },
    { href: `${base}/design`, label: t('navDesign'), match: (p: string) => p.startsWith(`${base}/design`) },
    { href: `${base}/ideas`, label: t('navIdeas'), match: (p: string) => p.startsWith(`${base}/ideas`) },
    { href: `${base}/orders`, label: t('navMine'), match: (p: string) => p.startsWith(`${base}/orders`) },
  ];
  return (
    <nav className="ps-nav" aria-label="3D printing">
      <div className="in">
        {items.map((i) => (
          <Link key={i.href} href={i.href} className="tab" aria-current={i.match(path) ? 'page' : undefined}>{i.label}</Link>
        ))}
        <div className="credits">
          {signedIn ? (
            <>
              <span aria-live="polite"><strong>{balance ?? '–'}</strong> {t('credits')}</span>
              <Link href={`${base}/wallet`} className="small">{t('topUp')}</Link>
            </>
          ) : (
            <Link href={`/${lang}/auth/login`} className="small">{t('signIn')}</Link>
          )}
        </div>
      </div>
    </nav>
  );
}
