-- 0125: Global Payouts recipients (Part 1, collection and status only). No money moves in this migration.
-- Rule (Fabian, 2026-12-14): Listavy never stores pro bank numbers for this flow. Stripe holds them.
--   * One recipient per pro. Stripe's recipient account id is the link.
--   * Destination summary is display only: bank name, last 4 digits, currency. Never full numbers.
--   * Pros read their own row. Only the service role writes it (edge functions).
--   * Platform switch global_payouts_enabled, default OFF. Flag OFF = no change to the release flow.
--   * pro_payout_details (0085) is NOT touched.

create table if not exists public.pro_payout_recipients (
  pro_id                uuid primary key references public.pros (id) on delete cascade,
  recipient_account_id  text not null unique,
  status                text not null default 'missing_information'
                          check (status in ('missing_information', 'pending', 'ready', 'rejected')),
  destination_bank_name text,
  destination_last4     text check (destination_last4 is null or destination_last4 ~ '^[0-9]{4}$'),
  destination_currency  text check (destination_currency is null or destination_currency ~ '^[A-Z]{3}$'),
  last_synced_at        timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

alter table public.pro_payout_recipients enable row level security;
revoke all on public.pro_payout_recipients from public, anon, authenticated;
grant select on public.pro_payout_recipients to authenticated;

create policy pro_payout_recipients_select_own on public.pro_payout_recipients
  for select to authenticated
  using (pro_id = (select auth.uid()));

-- Platform switch. Default OFF. Only the service role and the flag function read the raw row.
insert into public.platform_settings (key, value) values ('global_payouts_enabled', '{"enabled": false}')
  on conflict (key) do nothing;

-- Lets a signed-in pro ask whether the flow is on. Returns a boolean only.
create or replace function public.global_payouts_enabled()
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.platform_settings
                   where key = 'global_payouts_enabled'), false);
$$;

revoke execute on function public.global_payouts_enabled() from public, anon;
grant execute on function public.global_payouts_enabled() to authenticated, service_role;
