-- DRAFT. Not applied. Sam reviews with the deploy and runs it after migration 0126 and the payout-runner deploy.
-- Lives in supabase/ops/ (not a migration), the same as the other schedules. A cron call in a migration would fail
-- the PGlite rig, which has no pg_cron.
-- Schedule: every 15 minutes, minutes 5,20,35,50. Staggered away from release-payments (0,15,30,45) and
-- process-refunds (7,22,37,52). It runs only when global_payouts_sending_enabled is true (default OFF); the function
-- returns {skipped:"sending_off"} otherwise.
-- Auth: the same release_secret in Vault as release-payments (see release_flow_setup.sql). No new secret.
-- Idempotent: unschedules first.

select cron.unschedule(jobid) from cron.job where jobname = 'payout-runner';

select cron.schedule(
  'payout-runner',
  '5,20,35,50 * * * *',
  $cron$
  select net.http_post(
    url := 'https://qmugoumizvtvuzndhosq.supabase.co/functions/v1/payout-runner',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-release-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'release_secret' limit 1)),
    body := '{}'::jsonb
  );
  $cron$
);
