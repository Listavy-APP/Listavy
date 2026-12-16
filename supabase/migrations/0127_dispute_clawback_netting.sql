-- 0127: dispute clawback netting for queued Global Payouts (Part 2d). DRAFT for Sam's review. NOT applied.
-- Apply with 0126, before the merge (resolve_dispute calls the 0126 functions).
-- Change: only the post-release recovery branch of resolve_dispute. Everything else is the 0117 body, unchanged.
--   * Queue item exists and its batch is NOT sent (unbatched, quoted, needs_funding, failed, returned, canceled):
--       quoted/needs_funding batch is canceled (its unpulled items unlink and re-batch with the netting item).
--       netting = min(refund, queue item amount). Excess above the item stays a pro_recoveries row.
--   * Batch sent (pending, paid), or no queue item: the existing pro_recoveries insert, byte-for-byte.
-- resolve_fee_dispute: not changed. It acts only on payments in status 'disputed' (a held payment). A queued
--   payment is always released, so the fee path cannot reach a queue item (see the rig test).
create or replace function public.resolve_dispute(p_dispute uuid, p_outcome text, p_refund_dop integer default null::integer, p_reason text default null::text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  d record;
  p record;
  j record;
  v_pro uuid;
  v_plan text;
  v_rate integer;
  v_refund_dop integer;
  v_refund_minor bigint;
  v_kept_dop integer;
  v_kept_minor bigint;
  v_quote integer;
  v_kept_quote integer;
  v_kept_comm integer;
  v_kept_payout integer;
  v_balance bigint;
  v_other uuid;
  -- 0127: queue state for a post-release refund.
  v_has_queue boolean := false;
  v_queue_amount integer;
  v_queue_batch uuid;
  v_batch_status text;
  v_netted integer := 0;
  v_excess integer := 0;
begin
  if (select auth.uid()) is not null and not public.is_admin() then
    raise exception 'Solo el administrador puede resolver una disputa.';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'Escribe la razón de la decisión (mínimo 10 caracteres).';
  end if;

  select * into d from public.disputes where id = p_dispute for update;
  if not found then raise exception 'Disputa no encontrada.'; end if;
  if d.status <> 'open' or d.stage <> 'evidence' then raise exception 'La disputa ya fue decidida.'; end if;
  if now() < d.evidence_due_at then raise exception 'La ventana de evidencia aún no vence.'; end if;

  select * into p from public.payments where id = d.payment_id for update;
  select * into j from public.jobs where id = d.job_id;
  v_pro := j.pro_id;
  select plan into v_plan from public.pros where id = v_pro;

  if d.phase = 'pre_release' then
    if p.status <> 'disputed' then raise exception 'El pago no está congelado.'; end if;

    if p_outcome = 'release_full' then
      update public.payments set status = 'held' where id = p.id;

    elsif p_outcome = 'full_refund' then
      v_refund_dop := p.amount_dop;
      insert into public.refunds (payment_id, job_id, amount_dop, amount_minor, reason, dispute_id)
      values (p.id, d.job_id, v_refund_dop, p.amount_minor, 'dispute_full', d.id);

    elsif p_outcome = 'partial_refund' then
      if p_refund_dop is null or p_refund_dop <= 0 or p_refund_dop >= p.amount_dop then
        raise exception 'El reembolso parcial debe ser mayor que cero y menor que el monto del trabajo.';
      end if;
      -- Urgent fee (0117): the pro keeps the whole fee, so the refund cannot reach into it.
      if p_refund_dop > p.amount_dop - coalesce(p.urgent_fee_dop, 0) then
        raise exception 'El reembolso parcial no puede incluir la tarifa urgente, que queda con el profesional.';
      end if;
      v_refund_dop := p_refund_dop;
      v_refund_minor := round(p.amount_minor::numeric * v_refund_dop / p.amount_dop)::bigint;
      -- Client's kept cash (charged basis).
      v_kept_dop := p.amount_dop - v_refund_dop;
      v_kept_minor := p.amount_minor - v_refund_minor;
      -- Quote basis: the referral discount is part of the job price the pro earns on.
      -- Urgent fee (0117): the fee is outside the charged part, so it is outside both quote bases.
      v_quote := p.amount_dop - coalesce(p.urgent_fee_dop, 0) + (coalesce(p.referral_discount_dop, 0) + coalesce(p.discount_dop, 0));
      v_kept_quote := v_kept_dop - coalesce(p.urgent_fee_dop, 0) + (coalesce(p.referral_discount_dop, 0) + coalesce(p.discount_dop, 0));

      v_rate := case
        when j.job_type = 'diagnostic' then 15
        when v_plan = 'pro' then 8
        when v_quote < 5000 then 15
        when v_quote <= 25000 then 12
        else 10
      end;
      v_kept_comm := floor((v_kept_quote * v_rate * 2 + 100) / 200);
      if j.job_type = 'repair' and v_plan <> 'pro' and v_kept_comm < 400 then
        v_kept_comm := 400;
      end if;
      if j.job_type = 'repair' and v_kept_comm > 15000 then
        v_kept_comm := 15000;
      end if;
      -- First-job waiver (0108): a waived payment keeps no commission at any kept amount.
      if p.commission_waived then
        v_kept_comm := 0;
      end if;
      v_kept_comm := least(v_kept_comm, v_kept_quote);
      -- The kept urgent fee joins the pro's kept share in full. It is never commissioned.
      v_kept_payout := v_kept_quote - v_kept_comm + coalesce(p.urgent_fee_dop, 0);

      update public.payments
         set keep_dop = v_kept_dop,
             keep_minor = v_kept_minor,
             keep_pro_payout_dop = v_kept_payout,
             keep_commission_dop = v_kept_comm
       where id = p.id;
      insert into public.refunds (payment_id, job_id, amount_dop, amount_minor, reason, dispute_id)
      values (p.id, d.job_id, v_refund_dop, v_refund_minor, 'dispute_partial', d.id);

    elsif p_outcome = 'redo' then
      null;

    else
      raise exception 'Resultado no válido.';
    end if;

  else
    if p.status <> 'released' then raise exception 'El pago ya no está liberado.'; end if;
    if p_outcome = 'full_refund' then
      v_refund_dop := p.amount_dop;
    elsif p_outcome = 'partial_refund' then
      v_refund_dop := p_refund_dop;
    else
      raise exception 'Después de la liberación solo hay reembolso desde la reserva.';
    end if;
    if v_refund_dop is null or v_refund_dop <= 0 or v_refund_dop > p.amount_dop then
      raise exception 'El reembolso excede el monto del trabajo.';
    end if;

    lock table public.guarantee_reserve in share row exclusive mode;
    select coalesce(sum(case when entry_kind = 'funding' then amount_dop else -amount_dop end), 0)
      into v_balance from public.guarantee_reserve;
    if v_balance < v_refund_dop then raise exception 'Reserva de garantía insuficiente.'; end if;

    v_refund_minor := round(p.amount_minor::numeric * v_refund_dop / p.amount_dop)::bigint;
    insert into public.refunds (payment_id, job_id, amount_dop, amount_minor, reason, dispute_id)
    values (p.id, d.job_id, v_refund_dop, v_refund_minor, 'guarantee_refund', d.id);
    -- Global Payouts (0127): an unsent queued share is netted, not recovered. The netting never exceeds the
    -- queue item or the refund, so a partial refund nets exactly the refund. Anything above the item stays a recovery.
    select qi.amount_dop, qi.batch_id into v_queue_amount, v_queue_batch
      from public.payout_queue_items qi where qi.payment_id = p.id and qi.pulled_at is null for update;
    -- A pulled item is treated as no queue item: it falls to the existing recovery insert below.
    v_has_queue := found;
    if v_has_queue and v_queue_batch is not null then
      select pb.status into v_batch_status from public.payout_batches pb where pb.id = v_queue_batch;
    end if;

    if v_has_queue and coalesce(v_batch_status, 'unbatched') not in ('pending', 'paid') then
      if v_batch_status in ('quoted', 'needs_funding') then
        perform public.set_payout_batch_status(v_queue_batch, 'canceled', jsonb_build_object('failure_reason', 'dispute_clawback'));
      end if;
      v_netted := least(v_refund_dop, v_queue_amount);
      if v_netted > 0 then
        perform public.record_clawback_netting(p.id, v_pro, v_netted);
      end if;
      v_excess := v_refund_dop - greatest(v_netted, 0);
      if v_excess > 0 then
        insert into public.pro_recoveries (pro_id, dispute_id, amount_dop)
        values (v_pro, d.id, v_excess);
      end if;
    else
      insert into public.pro_recoveries (pro_id, dispute_id, amount_dop)
      values (v_pro, d.id, v_refund_dop);
    end if;
  end if;

  update public.disputes
     set decided_at = now(),
         decided_by = (select auth.uid()),
         decision_reason = trim(p_reason),
         outcome = p_outcome,
         refund_dop = v_refund_dop,
         stage = case when p_outcome = 'redo' then 'decided' else 'executed' end
   where id = d.id;

  -- Audit: one row per decision, in the Bitácora (admin_audit_log via admin_log).
  -- keep = charged amount minus refund. Redo keeps the full amount on hold until the redo is approved.
  perform public.admin_log(
    'dispute_decided',
    d.id,
    jsonb_build_object(
      'dispute_id', d.id,
      'payment_id', d.payment_id,
      'job_id', d.job_id,
      'phase', d.phase,
      'outcome', case p_outcome
                   when 'release_full' then 'release'
                   when 'partial_refund' then 'partial_refund'
                   when 'full_refund' then 'full_refund'
                   when 'redo' then 'redo'
                 end,
      'outcome_raw', p_outcome,
      'refund_dop', coalesce(v_refund_dop, 0),
      'keep_dop', p.amount_dop - coalesce(v_refund_dop, 0),
      'reason', trim(p_reason)
    )
  );

  if p_outcome = 'redo' then
    return 'redo_pending';
  end if;

  update public.disputes
     set status = case when p_outcome = 'release_full' then 'resolved_pro' else 'resolved_homeowner' end,
         resolved_at = now()
   where id = d.id;

  insert into public.dispute_notifications (dispute_id, recipient_id, kind, body)
  select d.id, x, 'decision', 'La disputa fue decidida. Motivo: ' || trim(p_reason) || ' Esta decisión es final en la plataforma.'
    from unnest(array[j.homeowner_id, j.pro_id]) as x
   where x is not null;

  return 'resolved';
end;
$function$;

