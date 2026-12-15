-- Sub Scheduler — Stage 4: partial-day call-outs
-- ---------------------------------------------------------------------------
-- HOW TO APPLY (once, BEFORE deploying the app version that has partial call-outs)
--   Supabase dashboard → SQL Editor → New query → paste this file → Run.
--
-- WHAT THIS DOES
--   Adds an optional time window to each absence. Both NULL = out the full day
--   (every existing row stays a full-day call-out). Both set = out only from
--   out_from until out_to; only classes overlapping that window need coverage.
--   Safe to re-run.

alter table public.absences add column if not exists out_from time;
alter table public.absences add column if not exists out_to   time;

alter table public.absences drop constraint if exists absences_window_check;
alter table public.absences add constraint absences_window_check check (
  (out_from is null and out_to is null)
  or (out_from is not null and out_to is not null and out_from < out_to)
);

-- Make PostgREST see the new columns immediately.
notify pgrst, 'reload schema';
