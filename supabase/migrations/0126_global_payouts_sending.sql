-- 0126: Global Payouts sending (Part 2). DRAFT for Sam's review. NOT applied. Apply before merge: release-payments calls
-- pro_recipient_ready and enqueue_payout_item, so merging first would break production release.
-- Rules (Fabian, 2026-11-19 and 2026-12-16):
--   * A released payment share goes to the queue only when the pro's recipient is 'ready' (0125).
--   * Queue amounts are NET (after recovery netting), in whole DOP.
--   * Money rows are never hard-deleted. A pre-send clawback marks the item pulled (pulled_at). It stays on its
--     batch if the batch is canceled. Unpulled items are unlinked from a failed, returned or canceled batch
--     (last_batch_id keeps the trail) so the next run can re-batch them.
--   * A clawback after a batch is sent is a 'netting' item (negative amount) against the pro's next payout.
--   * Batch id is the idempotency key source ("payout-batch-<id>"). A re-run reuses the row, never a second payout.
--   * 'needs_funding' waits for a manual funding step. It is never retried in a loop.
--   * Sending is gated by global_payouts_sending_enabled (default OFF). Queueing is not gated by it.
--   * Every batch status change writes admin_log (action 'payout_batch_status').
--   * pro_payout_details (0085) is NOT touched.

create table if not exists public.payout_batches (
  id                    uuid primary key default gen_random_uuid(),
  pro_id                uuid not null references public.pros (id) on delete cascade,
  status                text not null default 'quoted'
                          check (status in ('quoted', 'needs_funding', 'pending', 'paid', 'failed', 'returned', 'canceled')),
  total_dop             integer not null check (total_dop > 0),
  payout_intent_id      text unique,
  outbound_payment_id   text unique,
  estimated_fee_minor   bigint,
  fx_rate               numeric,
  dop_amount            integer,
  fx_lock_expires_at    timestamptz,
  failure_reason        text,
  raw                   jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.payout_queue_items (
  id                    uuid primary key default gen_random_uuid(),
  kind                  text not null check (kind in ('payment', 'netting')),
  payment_id            uuid references public.payments (id),
  clawback_payment_id   uuid references public.payments (id),
  pro_id                uuid not null references public.pros (id) on delete cascade,
  amount_dop            integer not null,
  batch_id              uuid references public.payout_batches (id),
  last_batch_id         uuid references public.payout_batches (id),
  pulled_at             timestamptz,
  pulled_reason         text,
  queued_at             timestamptz not null default now(),
  created_at            timestamptz not null default now(),
  constraint payout_queue_items_kind_amount check (
    (kind = 'payment' and payment_id is not null and clawback_payment_id is null and amount_dop >= 0)
    or (kind = 'netting' and payment_id is null and clawback_payment_id is not null and amount_dop < 0)
  )
);

-- One queue item per released payment, ever. A pulled item keeps its row, so a re-release cannot re-queue it.
create unique index if not exists payout_queue_items_one_per_payment
  on public.payout_queue_items (payment_id) where payment_id is not null;
-- One netting item per clawed payment.
create unique index if not exists payout_queue_items_one_netting_per_clawback
  on public.payout_queue_items (clawback_payment_id) where clawback_payment_id is not null;
create index if not exists payout_queue_items_open_by_pro
  on public.payout_queue_items (pro_id) where batch_id is null and pulled_at is null;

alter table public.payout_batches enable row level security;
alter table public.payout_queue_items enable row level security;
revoke all on public.payout_batches from public, anon, authenticated;
revoke all on public.payout_queue_items from public, anon, authenticated;
grant select on public.payout_batches to authenticated;
grant select on public.payout_queue_items to authenticated;

-- Pros read their own rows. Admins read all (for /admin/pagos). Only the service role writes.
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

-- Opens a batch from all open items for one pro (not pulled, not in a batch). Locks them so a concurrent run
-- cannot batch the same item twice. Returns no row when the open total is not positive.
create or replace function public.open_payout_batch(p_pro uuid)
returns table (new_batch_id uuid, new_total_dop integer)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_total integer;
  v_batch uuid;
begin
  perform 1 from public.payout_queue_items q
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null
   for update;

  select coalesce(sum(q.amount_dop), 0) into v_total
    from public.payout_queue_items q
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null;

  if v_total <= 0 then return; end if;

  insert into public.payout_batches (pro_id, status, total_dop)
  values (p_pro, 'quoted', v_total)
  returning id into v_batch;

  update public.payout_queue_items q
     set batch_id = v_batch
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null;

  perform public.admin_log('payout_batch_status', v_batch,
    jsonb_build_object('batch_id', v_batch, 'pro_id', p_pro, 'status', 'quoted', 'total_dop', v_total));

  new_batch_id := v_batch;
  new_total_dop := v_total;
  return next;
end;
$$;

revoke execute on function public.open_payout_batch(uuid) from public, anon, authenticated;
grant execute on function public.open_payout_batch(uuid) to service_role;

-- Moves a batch to a new status and stores the PayoutIntent / quote fields. Unlinks unpulled items from
-- failed, returned and canceled batches so they re-batch. Pulled items stay on their batch. Logs every change.
create or replace function public.set_payout_batch_status(p_batch uuid, p_status text, p_fields jsonb)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_pro uuid;
begin
  update public.payout_batches
     set status = p_status,
         failure_reason = coalesce(p_fields ->> 'failure_reason', failure_reason),
         payout_intent_id = coalesce(p_fields ->> 'payout_intent_id', payout_intent_id),
         outbound_payment_id = coalesce(p_fields ->> 'outbound_payment_id', outbound_payment_id),
         estimated_fee_minor = coalesce((p_fields ->> 'estimated_fee_minor')::bigint, estimated_fee_minor),
         fx_rate = coalesce((p_fields ->> 'fx_rate')::numeric, fx_rate),
         dop_amount = coalesce((p_fields ->> 'dop_amount')::integer, dop_amount),
         fx_lock_expires_at = coalesce((p_fields ->> 'fx_lock_expires_at')::timestamptz, fx_lock_expires_at),
         raw = coalesce(p_fields -> 'raw', raw),
         updated_at = now()
   where id = p_batch
  returning pro_id into v_pro;
  if not found then return false; end if;

  if p_status in ('failed', 'returned', 'canceled') then
    update public.payout_queue_items
       set last_batch_id = batch_id, batch_id = null
     where batch_id = p_batch and pulled_at is null;
  end if;

  perform public.admin_log('payout_batch_status', p_batch,
    jsonb_build_object('batch_id', p_batch, 'pro_id', v_pro, 'status', p_status, 'reason', p_fields ->> 'failure_reason'));
  return true;
end;
$$;

revoke execute on function public.set_payout_batch_status(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_payout_batch_status(uuid, text, jsonb) to service_role;

-- Clawback before send. Marks the payment's queue item pulled. Never deletes it.
-- Returns: 'pulled' (item removed from the open pool; if its batch was still quoted or needs funding, the batch is
-- canceled and its other open items are unlinked), 'not_queued', 'already_pulled', or 'negative_item_required'
-- (the batch was sent: call record_clawback_netting instead).
create or replace function public.pull_queued_payment(p_payment uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_item record;
  v_status text;
begin
  select * into v_item from public.payout_queue_items where payment_id = p_payment for update;
  if not found then return 'not_queued'; end if;
  if v_item.pulled_at is not null then return 'already_pulled'; end if;

  if v_item.batch_id is not null then
    select status into v_status from public.payout_batches where id = v_item.batch_id;
    if v_status in ('pending', 'paid') then return 'negative_item_required'; end if;
  end if;

  update public.payout_queue_items
     set pulled_at = now(), pulled_reason = p_reason
   where id = v_item.id;

  if v_item.batch_id is not null and v_status in ('quoted', 'needs_funding') then
    perform public.set_payout_batch_status(v_item.batch_id, 'canceled',
      jsonb_build_object('failure_reason', 'item_pulled'));
  end if;

  return 'pulled';
end;
$$;

revoke execute on function public.pull_queued_payment(uuid, text) from public, anon, authenticated;
grant execute on function public.pull_queued_payment(uuid, text) to service_role;

-- Clawback after send. Adds a negative item netted against the pro's next payout. Idempotent per clawed payment.
create or replace function public.record_clawback_netting(p_payment uuid, p_pro uuid, p_amount_dop integer)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_amount_dop <= 0 then return false; end if;
  insert into public.payout_queue_items (kind, clawback_payment_id, pro_id, amount_dop)
  values ('netting', p_payment, p_pro, -p_amount_dop)
  on conflict do nothing;
  return found;
end;
$$;

revoke execute on function public.record_clawback_netting(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.record_clawback_netting(uuid, uuid, integer) to service_role;
