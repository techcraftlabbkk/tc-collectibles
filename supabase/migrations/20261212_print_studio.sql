-- ============================================================================
-- 20261212  Print Studio: owner API, server-priced orders, safe credits
--
-- Safe to run more than once, and safe on a database that already has data.
-- Nothing is deleted. Where old data would break a new rule, the old row is
-- kept and only re-labelled (see "duplicates" below).
--
-- What this does
--   1. Locks down the two credit functions (anyone with the anon key could call them).
--   2. Credits a Stripe top-up exactly once, and adds to the balance (was: replaced it).
--   3. Makes order creation one all-or-nothing function (check, deduct, insert, ledger).
--   4. Makes cancelling refund exactly once.
--   5. Removes the policies that let a customer insert a free order or fake Meshy job.
--   6. Fixes the private 3d-models bucket policies and adds the public 3d-products bucket.
--   7. Adds studio_keys, print_uploads, print_products, print_requests.
--   8. Adds the new print_orders columns and relaxes the old scale/infill/material checks.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Credit functions: service role only, fixed search_path
-- ---------------------------------------------------------------------------
create or replace function public.increment_user_tokens(p_user_id uuid, p_amount integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'amount must be a positive number' using errcode = '22023';
  end if;
  insert into public.user_tokens (user_id, balance) values (p_user_id, p_amount)
  on conflict (user_id) do update
    set balance = public.user_tokens.balance + excluded.balance, updated_at = now();
end;
$$;

create or replace function public.deduct_user_tokens(p_user_id uuid, p_amount integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_balance integer;
begin
  if p_user_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'amount must be a positive number' using errcode = '22023';
  end if;
  select balance into v_balance from public.user_tokens where user_id = p_user_id for update;
  if v_balance is null or v_balance < p_amount then return false; end if;
  update public.user_tokens set balance = balance - p_amount, updated_at = now() where user_id = p_user_id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Ledger rules: one top-up per Stripe session, one deduction and one refund per order
-- ---------------------------------------------------------------------------
-- duplicates: keep the oldest row, re-label the extras (no money record is deleted).
with d as (
  select id, row_number() over (partition by stripe_session_id order by created_at, id) as rn
  from public.token_ledger where type = 'topup' and stripe_session_id is not null
)
update public.token_ledger l
   set stripe_session_id = l.stripe_session_id || '#duplicate-' || l.id::text
  from d where d.id = l.id and d.rn > 1;

with d as (
  select id, type, row_number() over (partition by print_order_id, type order by created_at, id) as rn
  from public.token_ledger where type in ('deduct', 'refund') and print_order_id is not null
)
update public.token_ledger l
   set print_order_id = null,
       description = coalesce(l.description, '') || ' (duplicate entry, order link removed 20261212)'
  from d where d.id = l.id and d.rn > 1;

create unique index if not exists token_ledger_topup_session_uidx
  on public.token_ledger (stripe_session_id) where type = 'topup' and stripe_session_id is not null;
create unique index if not exists token_ledger_deduct_order_uidx
  on public.token_ledger (print_order_id) where type = 'deduct' and print_order_id is not null;
create unique index if not exists token_ledger_refund_order_uidx
  on public.token_ledger (print_order_id) where type = 'refund' and print_order_id is not null;

-- ---------------------------------------------------------------------------
-- 3. print_orders: new columns, relaxed checks
-- ---------------------------------------------------------------------------
alter table public.print_orders
  add column if not exists kind text,                -- 'upload' | 'product' | 'request' (null = older order)
  add column if not exists ref_id text,              -- upload id, product id or request id
  add column if not exists stats jsonb,              -- what the SERVER measured
  add column if not exists quote jsonb,              -- the price breakdown the customer paid
  add column if not exists contact jsonb,            -- {name, phone, email}
  add column if not exists address jsonb,            -- {line1, line2, district, province, postcode}
  add column if not exists note text,
  add column if not exists idempotency_key text,
  add column if not exists file_path text,           -- path inside the private 3d-models bucket
  add column if not exists est_grams numeric,        -- also in 20260614, which may not have been run
  add column if not exists est_hours numeric;

alter table public.print_orders alter column scale_cm drop not null;

alter table public.print_orders drop constraint if exists print_orders_model_source_check;
alter table public.print_orders add constraint print_orders_model_source_check
  check (model_source in ('upload', 'ai_text', 'ai_image', 'catalog', 'catalogue', 'product', 'request'));

alter table public.print_orders drop constraint if exists print_orders_material_check;
alter table public.print_orders add constraint print_orders_material_check
  check (material in ('pla', 'petg', 'tpu', 'resin', 'metal'));

alter table public.print_orders drop constraint if exists print_orders_scale_cm_check;
alter table public.print_orders add constraint print_orders_scale_cm_check
  check (scale_cm is null or scale_cm between 1 and 100);

alter table public.print_orders drop constraint if exists print_orders_infill_percent_check;
alter table public.print_orders add constraint print_orders_infill_percent_check
  check (infill_percent between 5 and 100);

alter table public.print_orders drop constraint if exists print_orders_kind_check;
alter table public.print_orders add constraint print_orders_kind_check
  check (kind is null or kind in ('upload', 'product', 'request'));

create unique index if not exists print_orders_idempotency_uidx
  on public.print_orders (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists print_orders_created_idx on public.print_orders (created_at desc);
create index if not exists meshy_jobs_user_created_idx on public.meshy_jobs (user_id, created_at desc);

-- A customer must not be able to write an order (or a Meshy job) by hand.
drop policy if exists "Users insert own print orders" on public.print_orders;
drop policy if exists "Users insert meshy jobs" on public.meshy_jobs;

-- ---------------------------------------------------------------------------
-- 4. New tables. RLS is on and there is NO policy for anon or authenticated:
--    every read and write goes through the website's API (service role), which
--    also keeps model paths private.
-- ---------------------------------------------------------------------------
create table if not exists public.studio_keys (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 80),
  key_hash     text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),   -- sha-256 hex; the key itself is never stored
  hint         text,                                                        -- first characters, to tell keys apart
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create table if not exists public.print_uploads (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null default 'model' check (kind in ('model', 'image')),
  file_name     text not null,
  content_type  text,
  path          text not null unique,
  bytes         bigint not null check (bytes > 0 and bytes <= 52428800),
  status        text not null default 'pending' check (status in ('pending', 'measured', 'rejected')),
  stats         jsonb,
  reject_reason text,
  created_at    timestamptz not null default now(),
  measured_at   timestamptz
);
create index if not exists print_uploads_user_idx on public.print_uploads (user_id, created_at desc);

create table if not exists public.print_products (
  id             uuid primary key default gen_random_uuid(),
  name_en        text not null,
  name_th        text not null,
  description_en text not null default '',
  description_th text not null default '',
  model_path     text,                                   -- inside studio/ of the private 3d-models bucket; never sent to customers
  image_paths    text[] not null default '{}',           -- inside the public 3d-products bucket
  materials      text[] not null default array['pla'] check (cardinality(materials) >= 1 and materials <@ array['pla', 'petg', 'tpu']),
  colors         text[] not null default '{}',
  price_mode     text not null default 'auto' check (price_mode in ('auto', 'fixed')),
  price_thb      integer check (price_thb is null or price_thb between 1 and 1000000),
  stats          jsonb,
  active         boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (price_mode = 'auto' or price_thb is not null)
);
create index if not exists print_products_active_idx on public.print_products (active, created_at desc);

create table if not exists public.print_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  status      text not null default 'new' check (status in ('new', 'proof_sent', 'accepted', 'declined')),
  title       text not null,
  brief       text not null,
  size_mm     integer check (size_mm is null or size_mm between 5 and 1000),
  budget_thb  integer check (budget_thb is null or budget_thb between 0 and 10000000),
  image_paths text[] not null default '{}',              -- private 3d-models bucket, customer's own folder
  contact     jsonb,
  proof       jsonb,                                     -- {message, modelPath, imagePath, material, color, infillPercent, priceThb, stats, quote, sentAt}
  order_id    uuid references public.print_orders (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists print_requests_user_idx on public.print_requests (user_id, created_at desc);
create index if not exists print_requests_status_idx on public.print_requests (status, created_at desc);

drop trigger if exists update_print_products_updated_at on public.print_products;
create trigger update_print_products_updated_at before update on public.print_products
  for each row execute procedure public.update_updated_at_column();
drop trigger if exists update_print_requests_updated_at on public.print_requests;
create trigger update_print_requests_updated_at before update on public.print_requests
  for each row execute procedure public.update_updated_at_column();

alter table public.studio_keys     enable row level security;
alter table public.print_uploads   enable row level security;
alter table public.print_products  enable row level security;
alter table public.print_requests  enable row level security;

-- Belt and braces: the API roles get no table rights at all on the new tables,
-- and read-only on the money tables.
revoke all on public.studio_keys, public.print_uploads, public.print_products, public.print_requests
  from anon, authenticated;
revoke insert, update, delete, truncate on public.user_tokens, public.token_ledger, public.print_orders, public.meshy_jobs
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Storage
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('3d-models', '3d-models', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

insert into storage.buckets (id, name, public, file_size_limit)
values ('3d-products', '3d-products', true, 5242880)
on conflict (id) do update set public = true, file_size_limit = 5242880;

drop policy if exists "Users upload own models" on storage.objects;
drop policy if exists "Users read own models" on storage.objects;
drop policy if exists "Customers upload into own folder" on storage.objects;
drop policy if exists "Customers read own folder" on storage.objects;
drop policy if exists "Public read product pictures" on storage.objects;

-- A customer may write and read only inside the folder named after their own id.
-- The studio/ folder (owner files) matches no customer id, so it is closed to them.
create policy "Customers upload into own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = '3d-models' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Customers read own folder" on storage.objects
  for select to authenticated
  using (bucket_id = '3d-models' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Public read product pictures" on storage.objects
  for select using (bucket_id = '3d-products');

-- ---------------------------------------------------------------------------
-- 6. Money functions (service role only)
-- ---------------------------------------------------------------------------

-- 6a. Top-up: credited exactly once per Stripe session, balance ADDED to.
create or replace function public.credit_topup(p_user uuid, p_session text, p_tokens integer, p_description text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_inserted integer; v_balance integer;
begin
  if p_user is null or p_session is null or length(p_session) = 0 or p_tokens is null or p_tokens <= 0 or p_tokens > 100000 then
    raise exception 'bad top-up input' using errcode = '22023';
  end if;
  insert into public.token_ledger (user_id, amount, type, description, stripe_session_id)
  values (p_user, p_tokens, 'topup', coalesce(p_description, 'Purchased ' || p_tokens || ' credits via Stripe'), p_session)
  on conflict (stripe_session_id) where type = 'topup' and stripe_session_id is not null do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    insert into public.user_tokens (user_id, balance) values (p_user, p_tokens)
    on conflict (user_id) do update set balance = public.user_tokens.balance + excluded.balance, updated_at = now();
  end if;
  select balance into v_balance from public.user_tokens where user_id = p_user;
  return jsonb_build_object('credited', v_inserted = 1, 'balance', coalesce(v_balance, 0));
end;
$$;

-- 6b. Create an order: check, deduct, insert, ledger. All or nothing. Idempotent per (user, key).
--     The price (token_cost) is worked out by the server from measured data; this function only
--     refuses what is impossible.
create or replace function public.create_print_order(p_user uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cost integer := nullif(p->>'token_cost', '')::integer;
  v_key text := nullif(p->>'idempotency_key', '');
  v_kind text := p->>'kind';
  v_balance integer;
  v_existing public.print_orders;
  v_order public.print_orders;
  v_req public.print_requests;
begin
  if p_user is null or v_cost is null or v_cost < 1 or v_cost > 100000 or v_key is null or v_kind is null then
    raise exception 'bad order input' using errcode = '22023';
  end if;

  -- Lock this customer's wallet: two orders from one customer run one after the other.
  insert into public.user_tokens (user_id, balance) values (p_user, 0) on conflict (user_id) do nothing;
  select balance into v_balance from public.user_tokens where user_id = p_user for update;

  select * into v_existing from public.print_orders where user_id = p_user and idempotency_key = v_key;
  if found then
    return jsonb_build_object('ok', true, 'replayed', true, 'order', to_jsonb(v_existing), 'balance', v_balance);
  end if;

  if v_kind = 'request' then
    select * into v_req from public.print_requests
     where id = nullif(p->>'ref_id', '')::uuid and user_id = p_user for update;
    if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
    if v_req.status <> 'proof_sent' or v_req.proof is null
       or coalesce(v_req.proof->>'sentAt', '') <> coalesce(p->>'proof_sent_at', '') then
      return jsonb_build_object('ok', false, 'code', 'BAD_STATE');
    end if;
  end if;

  if v_balance < v_cost then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_TOKENS', 'balance', v_balance, 'needed', v_cost);
  end if;

  update public.user_tokens set balance = balance - v_cost, updated_at = now() where user_id = p_user;

  insert into public.print_orders (
    user_id, status, model_source, kind, ref_id, model_name, model_preview_url, file_path,
    material, color, scale_cm, infill_percent, quantity, token_cost,
    stats, quote, contact, address, note, idempotency_key,
    customer_email, customer_name, est_grams, est_hours
  ) values (
    p_user, 'pending', v_kind, v_kind, p->>'ref_id', coalesce(nullif(p->>'name', ''), 'Print'),
    nullif(p->>'image_url', ''), nullif(p->>'file_path', ''),
    p->>'material', coalesce(nullif(p->>'color', ''), 'white'),
    nullif(p->>'scale_cm', '')::integer, (p->>'infill_percent')::integer, (p->>'quantity')::integer, v_cost,
    p->'stats', p->'quote', p->'contact', p->'address', nullif(p->>'note', ''), v_key,
    p->'contact'->>'email', p->'contact'->>'name',
    nullif(p->'quote'->>'grams', '')::numeric, nullif(p->'quote'->>'hours', '')::numeric
  ) returning * into v_order;

  insert into public.token_ledger (user_id, amount, type, description, print_order_id)
  values (p_user, -v_cost, 'deduct', 'Print order: ' || v_order.model_name, v_order.id);

  if v_kind = 'request' then
    update public.print_requests set status = 'accepted', order_id = v_order.id where id = v_req.id;
  end if;

  return jsonb_build_object('ok', true, 'replayed', false, 'order', to_jsonb(v_order), 'balance', v_balance - v_cost);
end;
$$;

-- 6c. Cancel an order and refund it exactly once.
create or replace function public.cancel_print_order(p_order uuid, p_admin_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_order public.print_orders; v_inserted integer;
begin
  select * into v_order from public.print_orders where id = p_order for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  if v_order.status in ('cancelled', 'refunded') then
    return jsonb_build_object('ok', true, 'refunded', false, 'order', to_jsonb(v_order));
  end if;
  if v_order.status in ('shipped', 'delivered') then
    return jsonb_build_object('ok', false, 'code', 'BAD_TRANSITION', 'order', to_jsonb(v_order));
  end if;

  update public.print_orders
     set status = 'cancelled', admin_note = coalesce(p_admin_note, admin_note)
   where id = p_order returning * into v_order;

  insert into public.token_ledger (user_id, amount, type, description, print_order_id)
  values (v_order.user_id, v_order.token_cost, 'refund', 'Refund for order #' || left(v_order.id::text, 8), v_order.id)
  on conflict (print_order_id) where type = 'refund' and print_order_id is not null do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 1 then
    insert into public.user_tokens (user_id, balance) values (v_order.user_id, v_order.token_cost)
    on conflict (user_id) do update set balance = public.user_tokens.balance + excluded.balance, updated_at = now();
  end if;
  return jsonb_build_object('ok', true, 'refunded', v_inserted = 1, 'order', to_jsonb(v_order));
end;
$$;

-- Who may run them: the server (service role) and nobody else.
revoke all on function public.increment_user_tokens(uuid, integer) from public, anon, authenticated;
revoke all on function public.deduct_user_tokens(uuid, integer)    from public, anon, authenticated;
revoke all on function public.credit_topup(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.create_print_order(uuid, jsonb)      from public, anon, authenticated;
revoke all on function public.cancel_print_order(uuid, text)       from public, anon, authenticated;
grant execute on function public.increment_user_tokens(uuid, integer) to service_role;
grant execute on function public.deduct_user_tokens(uuid, integer)    to service_role;
grant execute on function public.credit_topup(uuid, text, integer, text) to service_role;
grant execute on function public.create_print_order(uuid, jsonb)      to service_role;
grant execute on function public.cancel_print_order(uuid, text)       to service_role;
