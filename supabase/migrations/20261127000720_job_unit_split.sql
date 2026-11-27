-- D-720: one writer is the default of a small or medium job. When its unit fails, the planner splits the job and the
-- one writer's unit is set aside as 'split' (kept for the history of the job, never started again).
alter table public.job_units drop constraint if exists job_units_status_check;
alter table public.job_units add constraint job_units_status_check check (status in ('pending', 'running', 'passed', 'failed', 'blocked', 'parked', 'split'));
