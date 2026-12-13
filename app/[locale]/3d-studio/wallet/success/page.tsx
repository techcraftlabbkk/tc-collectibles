import { redirect } from 'next/navigation';

// Old Stripe return address. Credits are now shown on the wallet page.
export default function Old({ params }: { params: { locale: string } }) {
  redirect(`/${params.locale === 'th' ? 'th' : 'en'}/3d-studio/wallet?topup=ok`);
}
