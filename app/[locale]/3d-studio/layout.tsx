import { ReactNode } from 'react';
import '@/app/studio.css';
import StudioNav from '@/components/studio/StudioNav';

export default function StudioLayout({ children, params }: { children: ReactNode; params: { locale: string } }) {
  return (
    <div className="ps" lang={params.locale === 'th' ? 'th' : 'en'}>
      <StudioNav />
      {children}
    </div>
  );
}
