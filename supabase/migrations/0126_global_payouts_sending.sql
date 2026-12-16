-- 0126: Global Payouts sending (Part 2): payout queue and batches. DRAFT for Sam's review. Not applied.
-- Rules (Fabian, 2026-11-19 and 2026-12-16):
--   * A released payment share goes to the queue only when the pro's recipient is 'ready' (0125).
--   * Queue amounts are NET (after recovery netting), in whole DOP.
--   * A clawback before a batch is sent pulls the item (no row change here; the app deletes the queue row).
--     A clawback after a batch is sent is a 'netting' item (negative amount) against the next payout.
--   * Batch id is the Stripe idempotency key source. A re-run reuses the row, never creates a second payout.
--   * 'needs_funding' waits for a manual funding step. It is never retried in a loop.
--   * Sending is gated by global_payouts_sending_enabled (default OFF). Queueing is not gated by it.
--   * pro_payout_details (0085) is NOT touched.

create table if not exists public.payout_batches (
  id                    uuid primary key default gen_random_uuid(),
  pro_id                uuid not null references public.pros (id) on delete cascade,
  status                text not null default 'quoted'
                          check (status in ('quoted', 'needs_funding', 'pending', 'paid', 'failed', 'returned', 'canceled')),
  total_dop             integer not null check (total_dop > 0),
  payout_intent_id      text unique,
  estimated_fee_minor   bigint,
  fx_rate               numeric(18, 8),
  dop_amount            integer,
  fx_lock_expires_at    timestamptz,
  failure_reason        text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.payout_queue_items (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('payment', 'netting')),
  payment_id    uuid references public.payments (id),
  pro_id        uuid not null references public.pros (id) on delete cascade,
  amount_dop    integer not null,
  batch_id      uuid references public.payout_batches (id),
  queued_at     timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  constraint payout_queue_items_kind_amount check (
    (kind = 'payment' and payment_id is not null and amount_dop >= 0)
    or (kind = 'netting' and payment_id is null and amount_dop < 0)
  )
);

-- One queue item per released payment, ever. Makes the enqueue idempotent.
create unique index if not exists payout_queue_items_one_per_payment
  on public.payout_queue_items (payment_id) where payment_id is not null;
create index if not exists payout_queue_items_open_by_pro
  on public.payout_queue_items (pro_id) where batch_id is null;

alter table public.payout_batches enable row level security;
alter table public.payout_queue_items enable row level security;
revoke all on public.payout_batches from public, anon, authenticated;
revoke all on public.payout_queue_items from public, anon, authenticated;
grant select on public.payout_batches to authenticated;
grant select on public.payout_queue_items to authenticated;

-- Pros read their own payout rows. Admins read all (for /admin/pagos). Only the service role writes.
create policy payout_batches_select_own on public.payout_batches
  for select to authenticated using (pro_id = (select auth.uid()));
create policy payout_batches_select_admin on public.payout_batches
  for select to authenticated using ((select public.is_admin()));
create policy payout_queue_items_select_own on public.payout_queue_items
  for select to authenticated using (pro_id = (select auth.uid()));
create policy payout_queue_items_select_admin on public.payout_queue_items
  for select to authenticated using ((select public.is_admin()));

-- Sending switch. Default OFF. With it OFF, the runner does nothing and the queue only accumulates.
insert into public.platform_settings (key, value) values ('global_payouts_sending_enabled', '{"enabled": false}')
  on conflict (key) do nothing;

-- True when the pro has a recipient in 'ready'. Service role only: release-payments calls it.
create or replace function public.pro_recipient_ready(p_pro uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.pro_payout_recipients r
     where r.pro_id = p_pro and r.status = 'ready'
  );
$$;

revoke execute on function public.pro_recipient_ready(uuid) from public, anon, authenticated;
grant execute on function public.pro_recipient_ready(uuid) to service_role;

-- Queues one released payment share, net of recovery. Idempotent: a second call for the same payment does nothing.
create or replace function public.enqueue_payout_item(p_payment uuid, p_pro uuid, p_net_dop integer)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  insert into public.payout_queue_items (kind, payment_id, pro_id, amount_dop)
  values ('payment', p_payment, p_pro, p_net_dop)
  on conflict do nothing;
  return found;
end;
$$;

revoke execute on function public.enqueue_payout_item(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.enqueue_payout_item(uuid, uuid, integer) to service_role;
