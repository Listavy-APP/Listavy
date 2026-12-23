-- 0128: payout batch status cannot regress. DRAFT, NOT APPLIED. Sam reviews, then applies before the sending flags turn on.
--
-- Why: stripe-recipient-webhook re-reads each PayoutIntent or OutboundPayment from Stripe, but events arrive out of
-- order. set_payout_batch_status (0126) had no guard, so a stale event could:
--   - move a paid batch back to pending (intent posted → pending after the outbound posted), leaving it stuck;
--   - move a paid batch to canceled, which unlinks its paid items so they are re-batched and paid again (double pay);
--   - revive a returned or failed batch.
--
-- Rules (state machine only; no policy choice):
--   - Same-state updates are allowed (they refresh raw and fields).
--   - paid moves only to returned (the funds came back). Anything else is ignored.
--   - failed, returned and canceled are terminal. A new send is a new batch.
--   - pending cannot move back to quoted or needs_funding.
--   - Every other transition is unchanged from 0126.
-- An ignored transition returns false and writes an admin_log entry, so the stale event is visible, not silent.
-- Grants are unchanged from 0126: service_role only.

create or replace function public.set_payout_batch_status(p_batch uuid, p_status text, p_fields jsonb)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_pro uuid;
  v_current text;
begin
  select pb.status, pb.pro_id into v_current, v_pro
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
