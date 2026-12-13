// Credit packs. Safe to import in the browser (no secrets, no Stripe).
// priceTHB is whole baht. The server turns it into satang when it makes a Stripe session.
export const CREDIT_PACKS = [
  { id: 'pack_50', label: 'Starter', tokens: 50, priceTHB: 150, popular: false },
  { id: 'pack_150', label: 'Popular', tokens: 150, priceTHB: 400, popular: true },
  { id: 'pack_350', label: 'Pro', tokens: 350, priceTHB: 850, popular: false },
] as const;

export type CreditPack = (typeof CREDIT_PACKS)[number];

export function findPack(id: unknown): CreditPack | undefined {
  return CREDIT_PACKS.find((p) => p.id === id);
}

/** Smallest pack that covers a shortfall, or the largest if none does. */
export function packForShortfall(missing: number): CreditPack {
  return CREDIT_PACKS.find((p) => p.tokens >= missing) ?? CREDIT_PACKS[CREDIT_PACKS.length - 1];
}
