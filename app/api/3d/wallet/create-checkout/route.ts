import { NextRequest, NextResponse } from 'next/server';
import { ApiError, errorResponse, readJson, requireUser } from '@/lib/apiAuth';
import { stripe } from '@/lib/stripeServer';
import { findPack } from '@/lib/creditPacks';
import { safeReturnPath } from '@/lib/validate';

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const body = await readJson(req);
    const pack = findPack(body.packId);
    if (!pack) throw new ApiError(400, 'BAD_INPUT', 'Unknown credit pack.');
    const locale = body.locale === 'th' ? 'th' : 'en';
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || req.headers.get('origin') || 'http://localhost:3000';
    const back = safeReturnPath(body.returnTo, locale);
    const sep = back.includes('?') ? '&' : '?';

    const checkout = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'thb',
          unit_amount: pack.priceTHB * 100,
          product_data: { name: `${pack.label} credit pack: ${pack.tokens} credits` },
        },
        quantity: 1,
      }],
      metadata: { type: 'wallet_topup', userId: user.id, packId: pack.id },
      customer_email: user.email ?? undefined,
      success_url: `${baseUrl}${back}${sep}topup=ok&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}${back}${sep}topup=cancelled`,
    });
    return NextResponse.json({ url: checkout.url });
  } catch (err) {
    return errorResponse(err);
  }
}
