begin;

create table if not exists public.weekly_research_checks (
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  source text not null,
  checked boolean not null,
  primary key (user_id, week_start, source)
);
alter table public.weekly_research_checks
  drop constraint if exists weekly_research_checks_source_check,
  add constraint weekly_research_checks_source_check check (source in (
    'tosoha1', 'mer', 'engineerinvestor', 'trendforce', 'semianalysis',
    'unrealtech', 'bizcafe', 'ai-frontier-korea', 'arbty',
    'normaltic', 'asianometry', 'invest-like-the-best',
    'x-frontier-labs', 'x-semianalysis', 'x-jukan', 'x-minervini', 'x-shortbear', 'x-citrini'
  ));
alter table public.weekly_research_checks enable row level security;
revoke all on public.weekly_research_checks from public, anon, authenticated;

create or replace function public.weekly_research_checklist(
  p_week_start date default null, p_source text default null, p_checked boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_week date := date_trunc('week', v_now at time zone 'Asia/Seoul')::date;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_week_start is not null or p_source is not null or p_checked is not null then
    if p_week_start is distinct from v_week then raise exception 'WEEK_CHANGED'; end if;
    if p_source is null or p_checked is null then raise exception 'INVALID_CHECK'; end if;
    insert into public.weekly_research_checks(user_id, week_start, source, checked)
      values (v_user, v_week, p_source, p_checked)
      on conflict (user_id, week_start, source) do update set checked=excluded.checked;
    if date_trunc('week', clock_timestamp() at time zone 'Asia/Seoul')::date <> v_week then
      raise exception 'WEEK_CHANGED';
    end if;
  end if;

  return jsonb_build_object(
    'week_start', v_week,
    'week_end', v_week + 6,
    'ends_at', (v_week + 7)::timestamp at time zone 'Asia/Seoul',
    'server_now', v_now,
    'checked', coalesce((select jsonb_agg(source order by source) from public.weekly_research_checks
      where user_id=v_user and week_start=v_week and checked), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.weekly_research_checklist(date,text,boolean) from public, anon;
grant execute on function public.weekly_research_checklist(date,text,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
