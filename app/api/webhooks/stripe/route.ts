import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { stripe } from '@/lib/stripeServer';
import { adminClient } from '@/lib/apiAuth';
import { findPack } from '@/lib/creditPacks';
import { UUID_RE } from '@/lib/validate';

export async function POST(req: NextRequest) {
  const body = await req.text();
  const sig = req.headers.get('stripe-signature');
  if (!sig || !process.env.STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Missing signature or webhook secret' }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    console.error('Stripe webhook signature error:', err.message);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return NextResponse.json({ received: true });
  }
  const session = event.data.object as Stripe.Checkout.Session;
  if (session.payment_status !== 'paid') return NextResponse.json({ received: true, ignored: 'not paid' });

  const db = adminClient();
  const { type, userId, orderId, packId } = session.metadata ?? {};

  // PSA card order payment
  if (type === 'card_order' && orderId) {
    const { error } = await db.from('orders')
      .update({ status: 'payment_received', updated_at: new Date().toISOString() }).eq('id', orderId);
    if (error) {
      console.error('Failed to update order status:', error);
      return NextResponse.json({ error: 'Order update failed' }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }

  // 3D Studio wallet top-up. Credits come from OUR pack table, never from a number in the metadata.
  if (userId && packId) {
    const pack = findPack(packId);
    if (!pack || !UUID_RE.test(userId) || session.currency !== 'thb' || session.amount_total !== pack.priceTHB * 100) {
      console.error('Top-up rejected: pack, user or amount does not match', session.id);
      return NextResponse.json({ received: true, ignored: 'mismatch' });
    }
    const { data, error } = await db.rpc('credit_topup', {
      p_user: userId, p_session: session.id, p_tokens: pack.tokens,
      p_description: `Bought the ${pack.label} pack (${pack.tokens} credits)`,
    });
    if (error) {
      console.error('Failed to credit top-up:', error);
      return NextResponse.json({ error: 'Credit failed' }, { status: 500 }); // Stripe will retry; the database makes that safe
    }
    return NextResponse.json({ received: true, credited: data?.credited ?? false });
  }
  return NextResponse.json({ received: true });
}
