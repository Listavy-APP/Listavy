-- 0131: booking drafts for the MCP start_booking tool. DRAFT, NOT APPLIED. Sam reviews, then applies.
--
-- Consent fence (standing note, 2027-01-01): this data is captured to run the service only; no use beyond
-- running the service, and no model training, is authorized until the terms carry consent language Fabian
-- approves word for word.
--
-- Agentic approval pattern (Fabian, 2027-01-01): Prepare, Disclose, Approve, Receipt, Cancel.
--   Prepare:  prepare_booking_draft writes a draft with a snapshot of what is disclosed. It creates no job and takes no money.
--   Disclose: the draft snapshot is the contract text: service, pro name, zone, day, window, total.
--   Approve:  confirm_booking_draft_pro records that the human confirmed THAT pro. approve_booking_draft then books
--             through create_fixed_booking, the same path as a normal fixed-price booking. The client pays in Listavy.
--   Receipt:  the draft keeps job_id and status 'converted'.
--   Cancel:   cancel_booking_draft, owner only, while the draft is still 'prepared'.
-- The draft never calls approve_quote by itself. Only approve_booking_draft does, after the pro is confirmed.
-- Money paths untouched: no payments, holds, releases, refunds, Stripe code, or payout flags.

-- 1. Table ---------------------------------------------------------------------
create table public.booking_drafts (
  id                      uuid primary key default gen_random_uuid(),
  homeowner_id            uuid not null references public.profiles (id),
  fixed_service_id        uuid not null references public.fixed_services (id),
  pro_id                  uuid not null references public.pros (id),
  municipality_id         uuid not null references public.municipalities (id),
  scheduled_date          date not null,
  scheduled_window        text not null check (scheduled_window in ('morning', 'afternoon', 'evening')),
  -- Disclosure snapshot: exactly what the customer was shown. Fixed at prepare time; a pro swap rewrites it and clears the confirmation.
  snap_service_name_es    text not null,
  snap_service_includes   text not null,
  snap_pro_name           text not null,
  snap_pro_zone           text not null,
  snap_price_dop          integer not null check (snap_price_dop > 0),
  -- The human's confirmation of the specific pro named in the snapshot.
  confirmed_pro_id        uuid references public.pros (id),
  confirmed_at            timestamptz,
  status                  text not null default 'prepared' check (status in ('prepared', 'converted', 'cancelled')),
  job_id                  uuid references public.jobs (id),
  expires_at              timestamptz not null default (now() + interval '24 hours'),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint booking_drafts_confirm_pair check ((confirmed_pro_id is null) = (confirmed_at is null)),
  constraint booking_drafts_job_when_converted check ((status = 'converted') = (job_id is not null))
);

create index booking_drafts_homeowner_idx on public.booking_drafts (homeowner_id, created_at desc);

-- 2. Shared pro gate -----------------------------------------------------------
-- Same rules as create_fixed_booking (0116): service active, pro approved, open, not demo, available,
-- same trade, opted into the service. Raises the same Spanish messages so the UI shows one wording.
create or replace function public.assert_bookable_fixed_pro(p_service_id uuid, p_pro_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_svc public.fixed_services;
  v_pro record;
begin
  select * into v_svc from public.fixed_services where id = p_service_id;
  if not found or not v_svc.active then
    raise exception 'Ese servicio no está disponible.' using errcode = '22023';
  end if;
  if p_pro_id = (select auth.uid()) then
    raise exception 'No puedes contratarte a ti mismo. Elige otro profesional.';
  end if;
  select p.trade, p.available, p.is_demo, p.closed_at, p.verification_status into v_pro
    from public.pros p where p.id = p_pro_id;
  if not found or v_pro.verification_status <> 'approved' or v_pro.closed_at is not null then
    raise exception 'Un profesional elegido no está disponible para este oficio.';
  end if;
  if v_pro.is_demo or not v_pro.available then
    raise exception 'Un profesional elegido no está disponible en este momento. Elige otro.';
  end if;
  if v_pro.trade <> v_svc.trade
     or not exists (select 1 from public.pro_fixed_services pfs
                     where pfs.pro_id = p_pro_id and pfs.fixed_service_id = p_service_id) then
    raise exception 'Ese profesional no ofrece este servicio a precio fijo. Elige otro.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.assert_bookable_fixed_pro(uuid, uuid) from public, anon, authenticated;

-- 3. Prepare -------------------------------------------------------------------
-- Creates a draft for the signed-in user only. No owner parameter exists, so a draft cannot be prepared for another account.
create or replace function public.prepare_booking_draft(
  p_service_id uuid,
  p_pro_id uuid,
  p_municipality_id uuid,
  p_date date,
  p_window text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_svc public.fixed_services;
  v_pro_name text;
  v_pro_zone text;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Debes entrar primero.'; end if;

  perform public.assert_bookable_fixed_pro(p_service_id, p_pro_id);

  if not exists (select 1 from public.municipalities where id = p_municipality_id) then
    raise exception 'Elige el municipio donde necesitas el servicio.' using errcode = '22023';
  end if;
  if p_window not in ('morning', 'afternoon', 'evening') then
    raise exception 'Horario no válido.';
  end if;
  if p_date < public.santo_domingo_today() then
    raise exception 'La fecha debe ser hoy o posterior.';
  end if;
  if p_date > public.santo_domingo_today() + 60 then
    raise exception 'Puedes agendar hasta 60 días después de hoy.';
  end if;

  -- Bound the number of drafts waiting for approval, so a client or agent cannot pile them up.
  if (select count(*) from public.booking_drafts
       where homeowner_id = v_uid and status = 'prepared' and expires_at > now()) >= 5 then
    raise exception 'Tienes 5 reservas por aprobar. Aprueba o cancela una antes de preparar otra.';
  end if;

  select * into v_svc from public.fixed_services where id = p_service_id;
  select coalesce(pr.full_name, 'Profesional'), p.zone into v_pro_name, v_pro_zone
    from public.pros p left join public.profiles pr on pr.id = p.id where p.id = p_pro_id;

  insert into public.booking_drafts (homeowner_id, fixed_service_id, pro_id, municipality_id, scheduled_date, scheduled_window,
                                     snap_service_name_es, snap_service_includes, snap_pro_name, snap_pro_zone, snap_price_dop)
  values (v_uid, p_service_id, p_pro_id, p_municipality_id, p_date, p_window,
          v_svc.name_es, v_svc.includes_es, v_pro_name, v_pro_zone, v_svc.price_dop)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.prepare_booking_draft(uuid, uuid, uuid, date, text) from public, anon;
grant execute on function public.prepare_booking_draft(uuid, uuid, uuid, date, text) to authenticated;

-- 4. Confirm the pro (the human picks, sees the name, confirms) ------------------
create or replace function public.confirm_booking_draft_pro(p_draft uuid, p_pro_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.booking_drafts;
begin
  select * into v_d from public.booking_drafts where id = p_draft and homeowner_id = (select auth.uid()) for update;
  if not found then raise exception 'No encontramos esa reserva en tu cuenta.'; end if;
  if v_d.status <> 'prepared' or v_d.expires_at <= now() then
    raise exception 'Esta reserva ya no se puede aprobar. Prepara una nueva.';
  end if;
  if p_pro_id <> v_d.pro_id then
    raise exception 'El profesional confirmado no coincide con el de la reserva. Cambia el profesional primero.';
  end if;
  update public.booking_drafts set confirmed_pro_id = p_pro_id, confirmed_at = now(), updated_at = now() where id = p_draft;
end;
$$;

revoke all on function public.confirm_booking_draft_pro(uuid, uuid) from public, anon;
grant execute on function public.confirm_booking_draft_pro(uuid, uuid) to authenticated;

-- 5. Swap the pro before payment: rewrites the snapshot and clears the confirmation -----
create or replace function public.swap_booking_draft_pro(p_draft uuid, p_new_pro_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.booking_drafts;
  v_pro_name text;
  v_pro_zone text;
begin
  select * into v_d from public.booking_drafts where id = p_draft and homeowner_id = (select auth.uid()) for update;
  if not found then raise exception 'No encontramos esa reserva en tu cuenta.'; end if;
  if v_d.status <> 'prepared' or v_d.expires_at <= now() then
    raise exception 'Esta reserva ya no se puede cambiar. Prepara una nueva.';
  end if;
  perform public.assert_bookable_fixed_pro(v_d.fixed_service_id, p_new_pro_id);

  select coalesce(pr.full_name, 'Profesional'), p.zone into v_pro_name, v_pro_zone
    from public.pros p left join public.profiles pr on pr.id = p.id where p.id = p_new_pro_id;

  update public.booking_drafts
     set pro_id = p_new_pro_id, snap_pro_name = v_pro_name, snap_pro_zone = v_pro_zone,
         confirmed_pro_id = null, confirmed_at = null, updated_at = now()
   where id = p_draft;
end;
$$;

revoke all on function public.swap_booking_draft_pro(uuid, uuid) from public, anon;
grant execute on function public.swap_booking_draft_pro(uuid, uuid) to authenticated;

-- 6. Approve: book through the normal fixed-price path, only after the confirmed pro matches the snapshot -----
create or replace function public.approve_booking_draft(p_draft uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.booking_drafts;
  v_zone text;
  v_job uuid;
begin
  select * into v_d from public.booking_drafts where id = p_draft and homeowner_id = (select auth.uid()) for update;
  if not found then raise exception 'No encontramos esa reserva en tu cuenta.'; end if;
  if v_d.status <> 'prepared' or v_d.expires_at <= now() then
    raise exception 'Esta reserva ya no se puede aprobar. Prepara una nueva.';
  end if;
  if v_d.confirmed_pro_id is null or v_d.confirmed_pro_id <> v_d.pro_id then
    raise exception 'Confirma el profesional antes de aprobar la reserva.';
  end if;

  v_zone := v_d.snap_pro_zone;
  -- Books exactly the disclosed service, pro, day and window. create_fixed_booking runs every gate again.
  v_job := public.create_fixed_booking(v_d.fixed_service_id, v_d.pro_id, v_zone, null,
                                       v_d.scheduled_date, v_d.scheduled_window, v_d.municipality_id);

  update public.booking_drafts set status = 'converted', job_id = v_job, updated_at = now() where id = p_draft;
  return v_job;
end;
$$;

revoke all on function public.approve_booking_draft(uuid) from public, anon;
grant execute on function public.approve_booking_draft(uuid) to authenticated;

-- 7. Cancel: owner only, only while still prepared --------------------------------
create or replace function public.cancel_booking_draft(p_draft uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.booking_drafts set status = 'cancelled', updated_at = now()
   where id = p_draft and homeowner_id = (select auth.uid()) and status = 'prepared';
  if not found then raise exception 'No se puede cancelar esta reserva.'; end if;
end;
$$;

revoke all on function public.cancel_booking_draft(uuid) from public, anon;
grant execute on function public.cancel_booking_draft(uuid) to authenticated;

-- 8. Access: the homeowner reads own drafts; admin reads all. No client writes; all changes go through the functions above. ----
alter table public.booking_drafts enable row level security;

create policy booking_drafts_select on public.booking_drafts for select
  using (homeowner_id = (select auth.uid()) or public.is_admin());

revoke all on public.booking_drafts from anon, authenticated;
grant select on public.booking_drafts to authenticated;
