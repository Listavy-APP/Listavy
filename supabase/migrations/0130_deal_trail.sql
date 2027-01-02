-- 0130: deal trail for jobs and quotes. DRAFT, NOT APPLIED. Sam reviews line by line, then applies.
--
-- Consent fence (standing note, 2027-01-01): this data is captured to run the service only; no use beyond
-- running the service, and no model training, is authorized until the terms carry consent language Fabian
-- approves word for word.
--
-- What already exists and is reused, unchanged:
--   - quotes keep every revision as its own row (revision_of, 0012), so a revised price never overwrites an older one.
--   - a pro's first priced offer updates the invited row (submit_quote, 0011). Those updates are captured here by trigger.
--   - fixed-price bookings insert an invited quote at the catalog price (0116). Captured here as the asking side.
--   - approve_quote sets jobs.approved_quote_id (0011). Captured here as the agreed outcome.
-- What is added: job_deal_events. Append-only, written only by the triggers below. Clients cannot write to it.
-- Not in this migration: a client budget. No budget field exists on jobs or service_requests. Adding one is a product decision.
-- Money paths untouched: no payments, holds, releases, refunds, payout flags, or Stripe code. The triggers only insert here.

-- 1. Event table ------------------------------------------------------------
create table public.job_deal_events (
  id                uuid primary key default gen_random_uuid(),
  job_id            uuid not null references public.jobs (id) on delete cascade,
  kind              text not null check (kind in (
                      'catalog_price',    -- fixed-price booking: the catalog price the pro accepted
                      'quote_offered',    -- a pro's first priced offer
                      'quote_revised',    -- a revision row: a counteroffer or revised quote
                      'quote_amended',    -- the amount of an existing priced quote changed (old amount kept)
                      'quote_declined',
                      'quote_withdrawn',
                      'quote_expired',
                      'agreed',           -- the approved quote: final agreed price
                      'lost'              -- the job closed without agreement
                    )),
  amount_dop        integer check (amount_dop is null or amount_dop > 0),
  amount_before_dop integer check (amount_before_dop is null or amount_before_dop > 0),
  pro_id            uuid references public.pros (id),
  quote_id          uuid references public.quotes (id),
  occurred_at       timestamptz not null default now(),
  created_at        timestamptz not null default now()
);

create index job_deal_events_job_idx on public.job_deal_events (job_id, occurred_at);

-- Append-only: rows are never updated. A job's own deletion removes its trail through the cascade above.
create or replace function public.job_deal_events_block_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'El historial de negociación no se puede modificar.';
end;
$$;

create trigger job_deal_events_no_update
  before update on public.job_deal_events
  for each row execute function public.job_deal_events_block_update();

-- 2. Quote events -----------------------------------------------------------
create or replace function public.quotes_record_deal_events()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.amount_dop is not null then
      insert into public.job_deal_events (job_id, kind, amount_dop, pro_id, quote_id, occurred_at)
      values (
        new.job_id,
        case
          when new.revision_of is not null then 'quote_revised'
          when new.status = 'invited' then 'catalog_price'
          else 'quote_offered'
        end,
        new.amount_dop, new.pro_id, new.id, coalesce(new.responded_at, new.created_at)
      );
    end if;
    return new;
  end if;

  -- UPDATE. The first priced offer: amount goes from null to a value (submit_quote).
  if old.amount_dop is null and new.amount_dop is not null then
    insert into public.job_deal_events (job_id, kind, amount_dop, pro_id, quote_id, occurred_at)
    values (new.job_id, 'quote_offered', new.amount_dop, new.pro_id, new.id, coalesce(new.responded_at, now()));
  -- A priced quote whose amount changed: keep the old amount as its own event.
  elsif old.amount_dop is not null and new.amount_dop is distinct from old.amount_dop then
    insert into public.job_deal_events (job_id, kind, amount_dop, amount_before_dop, pro_id, quote_id, occurred_at)
    values (new.job_id, 'quote_amended', new.amount_dop, old.amount_dop, new.pro_id, new.id, now());
  end if;

  -- A priced offer that closes without agreement. Invites that were never priced are not offers and are not recorded.
  if new.amount_dop is not null and new.status is distinct from old.status
     and new.status in ('declined', 'withdrawn', 'expired') then
    insert into public.job_deal_events (job_id, kind, amount_dop, pro_id, quote_id, occurred_at)
    values (new.job_id, 'quote_' || new.status, new.amount_dop, new.pro_id, new.id, now());
  end if;

  return new;
end;
$$;

create trigger quotes_record_deal_events_ins
  after insert on public.quotes
  for each row execute function public.quotes_record_deal_events();

create trigger quotes_record_deal_events_upd
  after update of amount_dop, status on public.quotes
  for each row execute function public.quotes_record_deal_events();

-- 3. Job outcome events -----------------------------------------------------
create or replace function public.jobs_record_deal_outcome()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  q record;
begin
  -- Agreed: an approved quote. Recorded once, when approved_quote_id first gets a value.
  if old.approved_quote_id is null and new.approved_quote_id is not null then
    select * into q from public.quotes where id = new.approved_quote_id;
    insert into public.job_deal_events (job_id, kind, amount_dop, pro_id, quote_id, occurred_at)
    values (new.id, 'agreed', q.amount_dop, q.pro_id, q.id, coalesce(new.approved_at, now()));
  end if;

  -- Lost: the job closed (cancelled or completed) with no approved quote.
  if new.status is distinct from old.status and new.status in ('cancelled', 'completed')
     and new.approved_quote_id is null then
    insert into public.job_deal_events (job_id, kind, occurred_at)
    values (new.id, 'lost', coalesce(new.closed_at, now()));
  end if;

  return new;
end;
$$;

create trigger jobs_record_deal_outcome
  after update of approved_quote_id, status on public.jobs
  for each row execute function public.jobs_record_deal_outcome();

-- 4. Access ------------------------------------------------------------------
-- Homeowner and admin see the whole trail of a job. A pro sees the events that name the pro (their own offers
-- and their own agreed price). Clients never write: no insert, update or delete policy exists.
alter table public.job_deal_events enable row level security;

create policy job_deal_events_select on public.job_deal_events for select
  using (
    public.is_admin()
    or public.is_job_homeowner(job_id)
    or pro_id = (select auth.uid())
  );

revoke all on public.job_deal_events from anon, authenticated;
grant select on public.job_deal_events to authenticated;
