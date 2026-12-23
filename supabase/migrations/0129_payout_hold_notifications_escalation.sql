-- 0129: payout hold, problem notifications, escalation. DRAFT, NOT APPLIED. Sam reviews, then applies.
--
-- Policy (Fabian, 2026-12-23):
--   1. No automatic re-attempt. Items of a failed or returned batch are HELD (held_at) and the runner
--      cannot batch them. An admin releases them (admin_release_payout_items). Release = manual re-send.
--   2. The pro is notified once, at the failed/returned transition. Not on runner passes or re-delivered events.
--   3. A failed/returned batch with held items unresolved for 48h escalates to admin.
--   4. A batch pending for more than 3 business days (Mon-Fri, America/Santo_Domingo) alerts admin.
-- Canceled batches keep their current behavior: their items return to the queue and are not held.

-- 1. The hold. Set only when a batch lands in failed or returned; cleared only by an admin release.
alter table public.payout_queue_items add column if not exists held_at timestamptz;

-- 2. Notification link. The pro's payout problem opens /pro/pagos. Otherwise identical to 0098.
create or replace function public.notification_link(p_kind text, p_data jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind = 'support_reply' then
      case when p_data->>'ticket_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           then '/ayuda/tickets/' || (p_data->>'ticket_id') else '/ayuda/tickets' end
    when p_kind like 'recurring\_%' then '/cuenta/recurrentes'
    when p_kind in ('payout_problem', 'pago_problema') then '/pro/pagos'
    when p_data->>'job_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then '/trabajos/' || (p_data->>'job_id')
    else null
  end;
$$;
revoke execute on function public.notification_link(text, jsonb) from public, anon, authenticated;

-- 3. Business days strictly after the day of p_from, through the day of p_to. Weekdays only (no holiday calendar).
create or replace function public.payout_business_days(p_from timestamptz, p_to timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from generate_series(
      ((p_from at time zone 'America/Santo_Domingo')::date + 1)::timestamp,
      (p_to at time zone 'America/Santo_Domingo')::date::timestamp,
      interval '1 day') d
   where extract(isodow from d) < 6;
$$;
revoke execute on function public.payout_business_days(timestamptz, timestamptz) from public, anon, authenticated;

-- 4. open_payout_batch: held items are never batched automatically. Otherwise identical to 0126.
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
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null and q.held_at is null
   for update;

  select coalesce(sum(q.amount_dop), 0) into v_total
    from public.payout_queue_items q
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null and q.held_at is null;

  if v_total <= 0 then return; end if;

  insert into public.payout_batches (pro_id, status, total_dop)
  values (p_pro, 'quoted', v_total)
  returning id into v_batch;

  update public.payout_queue_items q
     set batch_id = v_batch
   where q.pro_id = p_pro and q.batch_id is null and q.pulled_at is null and q.held_at is null;

  perform public.admin_log('payout_batch_status', v_batch,
    jsonb_build_object('batch_id', v_batch, 'pro_id', p_pro, 'status', 'quoted', 'total_dop', v_total));

  new_batch_id := v_batch;
  new_total_dop := v_total;
  return next;
end;
$$;
revoke execute on function public.open_payout_batch(uuid) from public, anon, authenticated;
grant execute on function public.open_payout_batch(uuid) to service_role;

-- 5. set_payout_batch_status: 0128 guard, plus the hold on failed/returned and the pro notification.
--    The notification fires only on a real transition into failed or returned. Same-state updates
--    and guard-ignored transitions never notify.
create or replace function public.set_payout_batch_status(p_batch uuid, p_status text, p_fields jsonb)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_pro uuid;
  v_current text;
  v_total integer;
begin
  select pb.status, pb.pro_id, pb.total_dop into v_current, v_pro, v_total
    from public.payout_batches pb where pb.id = p_batch for update;
  if not found then return false; end if;

  if p_status is distinct from v_current then
    if v_current in ('failed', 'returned', 'canceled')
       or (v_current = 'paid' and p_status <> 'returned')
       or (v_current = 'pending' and p_status in ('quoted', 'needs_funding')) then
      perform public.admin_log('payout_batch_status_ignored', p_batch,
        jsonb_build_object('batch_id', p_batch, 'pro_id', v_pro, 'from', v_current, 'to', p_status,
                           'reason', p_fields ->> 'failure_reason'));
      return false;
    end if;
  end if;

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
   where id = p_batch;

  if p_status in ('failed', 'returned') then
    -- Unlink and hold: no automatic re-send. Only an admin release returns these items to the queue.
    update public.payout_queue_items
       set last_batch_id = batch_id, batch_id = null, held_at = now()
     where batch_id = p_batch and pulled_at is null;
  elsif p_status = 'canceled' then
    -- Canceled batches never attempted payment. Items return to the queue as before (no hold).
    update public.payout_queue_items
       set last_batch_id = batch_id, batch_id = null
     where batch_id = p_batch and pulled_at is null;
  end if;

  perform public.admin_log('payout_batch_status', p_batch,
    jsonb_build_object('batch_id', p_batch, 'pro_id', v_pro, 'status', p_status, 'reason', p_fields ->> 'failure_reason'));

  if p_status in ('failed', 'returned') and p_status is distinct from v_current then
    perform public.notify_user_push(v_pro, 'payout_problem', 'Hubo un problema con tu pago',
      'Tu pago de RD$' || to_char(v_total, 'FM999,999,999,990') || ' no pudo completarse. Ya lo estamos revisando — no tienes que hacer nada. Te avisaremos cuando se resuelva.',
      '/pro/pagos', true);
    perform public.notify_user_email(v_pro, 'payout_problem', jsonb_build_object('amount_dop', v_total), true, false);
    perform public.notify_user_whatsapp(v_pro, 'pago_problema', jsonb_build_object('amount_dop', v_total), true);
  end if;

  return true;
end;
$$;
revoke execute on function public.set_payout_batch_status(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_payout_batch_status(uuid, text, jsonb) to service_role;

-- 6. Admin release: the manual re-send. Clears the hold on a failed or returned batch's held items.
--    The next runner pass batches and sends them. Written to the admin audit log.
create or replace function public.admin_release_payout_items(p_batch uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_status text;
  v_n integer;
begin
  if not public.is_admin() then raise exception 'No autorizado.'; end if;
  select pb.status into v_status from public.payout_batches pb where pb.id = p_batch;
  if v_status is null or v_status not in ('failed', 'returned') then
    raise exception 'El lote no está fallido ni devuelto.';
  end if;

  update public.payout_queue_items
     set held_at = null
   where last_batch_id = p_batch and batch_id is null and pulled_at is null and held_at is not null;
  get diagnostics v_n = row_count;

  perform public.admin_log('payout_release', p_batch,
    jsonb_build_object('batch_id', p_batch, 'released', v_n));
  return v_n;
end;
$$;
revoke execute on function public.admin_release_payout_items(uuid) from public, anon;
grant execute on function public.admin_release_payout_items(uuid) to authenticated;

-- 7. Attention rows. One definition, used by the admin list and by the runner's scan.
--    unresolved_problem: failed or returned, older than 48h, with at least one item still held and unpulled.
--    stale_pending: pending for more than 3 business days.
create or replace function public.payout_attention_core(p_now timestamptz)
returns table (kind text, batch_id uuid, pro_id uuid, pro_name text, total_dop integer, status text, since timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select 'unresolved_problem'::text, b.id, b.pro_id, p.full_name, b.total_dop, b.status, b.updated_at
    from public.payout_batches b
    left join public.profiles p on p.id = b.pro_id
   where b.status in ('failed', 'returned')
     and b.updated_at < p_now - interval '48 hours'
     and exists (
       select 1 from public.payout_queue_items q
        where q.last_batch_id = b.id and q.held_at is not null and q.pulled_at is null and q.batch_id is null)
  union all
  select 'stale_pending'::text, b.id, b.pro_id, p.full_name, b.total_dop, b.status, b.updated_at
    from public.payout_batches b
    left join public.profiles p on p.id = b.pro_id
   where b.status = 'pending'
     and public.payout_business_days(b.updated_at, p_now) > 3;
$$;
revoke execute on function public.payout_attention_core(timestamptz) from public, anon, authenticated, service_role;

-- Admin view of the same rows (admin session, aal2 via is_admin()).
create or replace function public.admin_payout_attention()
returns table (kind text, batch_id uuid, pro_id uuid, pro_name text, total_dop integer, status text, since timestamptz)
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public.is_admin() then raise exception 'No autorizado.'; end if;
  return query select * from public.payout_attention_core(now());
end;
$$;
revoke execute on function public.admin_payout_attention() from public, anon;
grant execute on function public.admin_payout_attention() to authenticated;

-- 8. Escalation scan (runner, service role). One admin_audit_log row per batch per reason, never repeated.
create or replace function public.payout_escalation_scan(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  v_n integer := 0;
  v_action text;
begin
  for r in select * from public.payout_attention_core(p_now) loop
    v_action := case when r.kind = 'unresolved_problem' then 'payout_escalation' else 'payout_stale_pending' end;
    if not exists (
      select 1 from public.admin_audit_log a
       where a.action = v_action and a.target_id = r.batch_id and a.details->>'reason' = r.kind) then
      insert into public.admin_audit_log (actor_id, action, target_id, details)
      values (null, v_action, r.batch_id,
              jsonb_build_object('batch_id', r.batch_id, 'pro_id', r.pro_id, 'total_dop', r.total_dop,
                                 'status', r.status, 'since', r.since, 'reason', r.kind));
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.payout_escalation_scan(timestamptz) from public, anon, authenticated;
grant execute on function public.payout_escalation_scan(timestamptz) to service_role;

-- 9. Escalation from the runner for a stuck intent Stripe refuses to cancel. Once per batch per reason.
create or replace function public.payout_record_escalation(p_batch uuid, p_reason text, p_details jsonb default '{}'::jsonb)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  if exists (select 1 from public.admin_audit_log a
              where a.action = 'payout_escalation' and a.target_id = p_batch and a.details->>'reason' = p_reason) then
    return false;
  end if;
  insert into public.admin_audit_log (actor_id, action, target_id, details)
  values (null, 'payout_escalation', p_batch,
          coalesce(p_details, '{}'::jsonb) || jsonb_build_object('batch_id', p_batch, 'reason', p_reason));
  return true;
end;
$$;
revoke execute on function public.payout_record_escalation(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.payout_record_escalation(uuid, text, jsonb) to service_role;
