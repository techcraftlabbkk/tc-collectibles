// SHARED PRICING. This file is copied verbatim to the website (lib/printQuote.ts).
// The website's server result is the one the customer pays; the app uses the same sum for margins and automatic prices.
// Change numbers here, copy the file to the other repo, and run the test vectors in both.

// gramsPerHour is for a Bambu Lab P2S, 0.4 nozzle, 0.20 mm Standard, set below what it reaches on plain cubes
// (27 to 57 g/h measured by Bambu Studio on 30 and 60 mm cubes) because detailed parts are slower.

export const QUOTE_VERSION = 1;

export type OrderMaterial = 'pla' | 'petg' | 'tpu';

export const PRICING = {
  currency: 'THB',
  /** Lowest price per credit across the packs (850 THB / 350), so no pack sells prints below price. */
  thbPerToken: 2.43,
  setupThb: 30,
  machineThbPerHour: 15,
  warmupHours: 0.25,
  shippingThb: 50,
  minOrderThb: 99,
  maxSizeMm: 250,
  minSizeMm: 5,
  maxQuantity: 10,
  materials: {
    pla: { label: 'PLA', density: 1.24, thbPerGram: 1.5, gramsPerHour: 28 },
    petg: { label: 'PETG', density: 1.27, thbPerGram: 1.8, gramsPerHour: 22 },
    tpu: { label: 'TPU', density: 1.21, thbPerGram: 3.0, gramsPerHour: 10 },
  } as Record<OrderMaterial, { label: string; density: number; thbPerGram: number; gramsPerHour: number }>,
} as const;

export interface QuoteInput {
  volumeMm3: number; // solid volume of ONE copy
  areaMm2: number; // surface area of ONE copy
  material: OrderMaterial;
  infillPercent: number; // 5..100
  wallMm?: number; // total wall thickness, default 0.9
  quantity: number; // 1..10
}

export interface Quote {
  version: number;
  gramsEach: number;
  hoursEach: number;
  grams: number;
  hours: number;
  printThb: number;
  shippingThb: number;
  totalThb: number;
  tokens: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function quotePrint(i: QuoteInput): Quote {
  const m = PRICING.materials[i.material];
  if (!m) throw new Error(`Unknown material: ${i.material}`);
  for (const [k, v] of Object.entries({ volumeMm3: i.volumeMm3, areaMm2: i.areaMm2, infillPercent: i.infillPercent }))
    if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid ${k}`);
  if (!Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > PRICING.maxQuantity) throw new Error('Invalid quantity');
  const infill = Math.min(100, Math.max(5, i.infillPercent)) / 100;
  const shell = Math.min(i.volumeMm3, i.areaMm2 * (i.wallMm ?? 0.9));
  const plasticMm3 = shell + (i.volumeMm3 - shell) * infill;
  const gramsEach = Math.max(1, round1((plasticMm3 / 1000) * m.density));
  const hoursEach = Math.max(0.2, round1(gramsEach / m.gramsPerHour + PRICING.warmupHours));
  const grams = round1(gramsEach * i.quantity);
  const hours = round1(hoursEach * i.quantity);
  const printThb = Math.max(
    PRICING.minOrderThb - PRICING.shippingThb,
    Math.ceil(PRICING.setupThb + grams * m.thbPerGram + hours * PRICING.machineThbPerHour),
  );
  const totalThb = printThb + PRICING.shippingThb;
  return {
    version: QUOTE_VERSION, gramsEach, hoursEach, grams, hours, printThb,
    shippingThb: PRICING.shippingThb, totalThb, tokens: Math.ceil(totalThb / PRICING.thbPerToken),
  };
}
