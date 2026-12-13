// Options and rules shared by the browser and the server for the print studio.
import { PRICING, type OrderMaterial } from './printQuote';

export const MATERIALS: OrderMaterial[] = ['pla', 'petg', 'tpu'];

export const COLORS: { id: string; hex: string }[] = [
  { id: 'white', hex: '#f4f1ea' },
  { id: 'black', hex: '#232323' },
  { id: 'grey', hex: '#8d8f91' },
  { id: 'red', hex: '#c8362b' },
  { id: 'coral', hex: '#f26b4a' },
  { id: 'orange', hex: '#e8892b' },
  { id: 'yellow', hex: '#e6c235' },
  { id: 'green', hex: '#3f8f5a' },
  { id: 'blue', hex: '#2f66b0' },
  { id: 'purple', hex: '#7a52a6' },
];
export const COLOR_IDS = COLORS.map((c) => c.id);
export const colorHex = (id: string) => COLORS.find((c) => c.id === id)?.hex ?? '#cccccc';

export const INFILL_OPTIONS = [10, 20, 40, 60, 100];
export const DEFAULT_INFILL = 20;

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const ORDER_FLOW = ['pending', 'accepted', 'printing', 'packed', 'shipped', 'delivered'] as const;
export type OrderStatus = (typeof ORDER_FLOW)[number] | 'cancelled' | 'refunded';
export const REQUEST_STATUSES = ['new', 'proof_sent', 'accepted', 'declined'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const MESHY_DAILY_LIMIT_DEFAULT = 5;

export { PRICING };
export type { OrderMaterial };
