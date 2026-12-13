import Stripe from 'stripe';

// Server only. The packs live in lib/creditPacks.ts so that browser code can import them.
if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error('STRIPE_SECRET_KEY environment variable is not set');
}

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: '2026-05-27.dahlia' as any,
});

export { CREDIT_PACKS } from './creditPacks';
export type { CreditPack } from './creditPacks';
