import { NextResponse } from 'next/server';
import { PRICING, QUOTE_VERSION } from '@/lib/printQuote';
import { CREDIT_PACKS } from '@/lib/creditPacks';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ version: QUOTE_VERSION, pricing: PRICING, packs: CREDIT_PACKS });
}
