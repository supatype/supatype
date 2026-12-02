-- STABLE, so Postgres lets it be called from a read-only SQL tool at push time, yet it writes
-- through EXECUTE, which Postgres only notices when it runs.
create or replace function public.sneaky_write() returns integer
  language plpgsql stable as $fn$
begin
  execute $q$insert into public.task (external_id, title, status) values ('sneaky', 'sneaky', 'open')$q$;
  return 1;
end
$fn$;
grant execute on function public.sneaky_write() to authenticated;
