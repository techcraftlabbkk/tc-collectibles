'use client';
import { useT } from './useStudio';

export interface Delivery {
  name: string; phone: string; line1: string; line2: string; district: string; province: string; postcode: string;
}
export const EMPTY_DELIVERY: Delivery = { name: '', phone: '', line1: '', line2: '', district: '', province: '', postcode: '' };
export type DeliveryErrors = Partial<Record<keyof Delivery, string>>;

export function validateDelivery(d: Delivery, t: ReturnType<typeof useT>['t']): DeliveryErrors {
  const e: DeliveryErrors = {};
  if (d.name.trim().length < 2) e.name = t('required');
  if (!/^[0-9+\-() ]{8,20}$/.test(d.phone.trim())) e.phone = d.phone.trim() ? t('badPhone') : t('required');
  if (d.line1.trim().length < 3) e.line1 = t('required');
  if (d.district.trim().length < 2) e.district = t('required');
  if (d.province.trim().length < 2) e.province = t('required');
  if (!/^[0-9]{5}$/.test(d.postcode.trim())) e.postcode = d.postcode.trim() ? t('badPostcode') : t('required');
  return e;
}
export const toApiContact = (d: Delivery) => ({ name: d.name.trim(), phone: d.phone.trim() });
export const toApiAddress = (d: Delivery) => ({ line1: d.line1.trim(), line2: d.line2.trim(), district: d.district.trim(), province: d.province.trim(), postcode: d.postcode.trim() });

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="f" htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <p className="hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="err" id={`${id}-err`} role="alert">{error}</p>}
    </div>
  );
}

export default function DeliveryForm({ value, onChange, errors, idPrefix = 'd' }: { value: Delivery; onChange: (v: Delivery) => void; errors: DeliveryErrors; idPrefix?: string }) {
  const { t } = useT();
  const set = (k: keyof Delivery) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  const p = (k: keyof Delivery, extra: Record<string, unknown> = {}) => ({
    id: `${idPrefix}-${k}`, value: value[k], onChange: set(k), 'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? `${idPrefix}-${k}-err` : undefined, ...extra,
  });
  return (
    <div className="stack">
      <div className="grid2">
        <Field id={`${idPrefix}-name`} label={t('contactName')} error={errors.name}><input type="text" autoComplete="name" {...p('name')} /></Field>
        <Field id={`${idPrefix}-phone`} label={t('contactPhone')} hint={t('phoneHint')} error={errors.phone}><input type="tel" inputMode="tel" autoComplete="tel" {...p('phone')} /></Field>
      </div>
      <Field id={`${idPrefix}-line1`} label={t('line1')} hint={t('line1Hint')} error={errors.line1}><input type="text" autoComplete="address-line1" {...p('line1')} /></Field>
      <Field id={`${idPrefix}-line2`} label={t('line2')}><input type="text" autoComplete="address-line2" {...p('line2')} /></Field>
      <div className="grid2">
        <Field id={`${idPrefix}-district`} label={t('district')} error={errors.district}><input type="text" autoComplete="address-level3" {...p('district')} /></Field>
        <Field id={`${idPrefix}-province`} label={t('province')} error={errors.province}><input type="text" autoComplete="address-level1" {...p('province')} /></Field>
      </div>
      <div style={{ maxWidth: 220 }}>
        <Field id={`${idPrefix}-postcode`} label={t('postcode')} error={errors.postcode}><input type="text" inputMode="numeric" maxLength={5} autoComplete="postal-code" {...p('postcode')} /></Field>
      </div>
    </div>
  );
}
