begin;

-- Apply after daily-notes.sql. Periods are owner-private and compatible with old clients.
-- Existing tasks start as AM; unfinished ones display as PM from 12:00 KST.
alter table public.daily_tasks add column if not exists period text not null default 'am'
  constraint daily_tasks_period_valid check (period in ('am','pm'));

create or replace function public.daily_plan_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_day date := (v_now at time zone 'Asia/Seoul')::date;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  perform 1 from public.daily_plans where user_id=v_user and day<v_day order by day for update;
  insert into public.daily_rewards(user_id,day,settled_at)
    select p.user_id,p.day,v_now from public.daily_plans p
    where p.user_id=v_user and p.day<v_day
      and exists(select 1 from public.daily_tasks t where t.user_id=p.user_id and t.day=p.day)
      and not exists(select 1 from public.daily_tasks t where t.user_id=p.user_id and t.day=p.day
        and (t.completed_at is null or t.completed_at >= (p.day+1)::timestamp at time zone 'Asia/Seoul'))
    on conflict(user_id,day) do update set settled_at=excluded.settled_at where public.daily_rewards.settled_at is null;
  return jsonb_build_object(
    'day',v_day,'server_now',v_now,'ends_at',(v_day+1)::timestamp at time zone 'Asia/Seoul',
    'revision',coalesce((select revision from public.daily_plans where user_id=v_user and day=v_day),0),
    'level',1+(select count(*) from public.daily_rewards where user_id=v_user and day<v_day and settled_at is not null),
    'awarded',false,'reward_policy','kst_midnight','period_policy','kst_noon',
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'note',note,'period',case
      when period='am' and coalesce(completed_at,v_now) >= (day+time '12:00') at time zone 'Asia/Seoul' then 'pm'
      else period end,'completed',completed_at is not null) order by position,id)
      from public.daily_tasks where user_id=v_user and day=v_day),'[]'::jsonb)
  );
end;
$$;

create or replace function public.daily_plan_update(
  p_day date,p_revision bigint,p_action text,
  p_tasks jsonb default null,p_task_id uuid default null,p_completed boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_day date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_revision bigint;
  v_task jsonb;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_position integer := 0;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_day is distinct from v_day then raise exception 'DAY_CHANGED'; end if;
  if p_action is null or p_action not in ('save','check','finish') then raise exception 'INVALID_ACTION'; end if;
  perform public.daily_plan_state();
  if p_action='save' then
    insert into public.daily_plans(user_id,day) values(v_user,v_day) on conflict do nothing;
  end if;
  select revision into v_revision from public.daily_plans where user_id=v_user and day=v_day for update;
  if not found then raise exception 'PLAN_REQUIRED'; end if;
  if p_day is distinct from (clock_timestamp() at time zone 'Asia/Seoul')::date then raise exception 'DAY_CHANGED'; end if;
  if p_revision is distinct from v_revision then raise exception 'PLAN_CHANGED'; end if;
  if p_action='save' then
    if p_tasks is null or jsonb_typeof(p_tasks)<>'array' then raise exception 'INVALID_TASKS'; end if;
    if jsonb_array_length(p_tasks) > 20 or octet_length(p_tasks::text)>200000 then raise exception 'INVALID_TASKS'; end if;
    for v_task in select value from jsonb_array_elements(p_tasks) loop
      if jsonb_typeof(v_task)<>'object' or jsonb_typeof(v_task->'title') is distinct from 'string'
        or char_length(btrim(v_task->>'title')) not between 1 and 160 then raise exception 'INVALID_TASKS'; end if;
      if (v_task ? 'note' and jsonb_typeof(v_task->'note') not in ('string','null'))
        or char_length(coalesce(v_task->>'note','')) > 2000 then raise exception 'INVALID_NOTE'; end if;
      if v_task ? 'period' and (jsonb_typeof(v_task->'period') is distinct from 'string'
        or v_task->>'period' not in ('am','pm')) then raise exception 'INVALID_PERIOD'; end if;
      begin v_id := (v_task->>'id')::uuid;
      exception when invalid_text_representation then raise exception 'INVALID_TASKS'; end;
      if v_id is null or v_id=any(v_ids) then raise exception 'INVALID_TASKS'; end if;
      v_ids := array_append(v_ids,v_id);
      insert into public.daily_tasks(user_id,day,id,title,note,period,position)
        values(v_user,v_day,v_id,btrim(v_task->>'title'),coalesce(v_task->>'note',''),
          coalesce(v_task->>'period',case when (clock_timestamp() at time zone 'Asia/Seoul')::time < time '12:00' then 'am' else 'pm' end),v_position)
        on conflict(user_id,day,id) do update set title=excluded.title,position=excluded.position,
          period=case when v_task ? 'period' then excluded.period else public.daily_tasks.period end,
          note=case when v_task ? 'note' then excluded.note else public.daily_tasks.note end,
          completed_at=case when public.daily_tasks.title=excluded.title then public.daily_tasks.completed_at else null end,
          updated_at=clock_timestamp();
      v_position := v_position+1;
    end loop;
    delete from public.daily_tasks where user_id=v_user and day=v_day and not(id=any(v_ids));
  elsif p_action='check' then
    if p_completed is null then raise exception 'INVALID_TASKS'; end if;
    update public.daily_tasks set
      period=case when period='am' and (completed_at is null or not p_completed)
        and clock_timestamp() >= (day+time '12:00') at time zone 'Asia/Seoul' then 'pm' else period end,
      completed_at=case when p_completed then coalesce(completed_at,clock_timestamp()) else null end,updated_at=clock_timestamp()
      where user_id=v_user and day=v_day and id=p_task_id;
    if not found then raise exception 'TASK_NOT_FOUND'; end if;
  elsif p_action='finish' then
    if not exists(select 1 from public.daily_tasks where user_id=v_user and day=v_day)
      or exists(select 1 from public.daily_tasks where user_id=v_user and day=v_day and completed_at is null) then raise exception 'TASKS_REMAIN'; end if;
  end if;
  if p_day is distinct from (clock_timestamp() at time zone 'Asia/Seoul')::date then raise exception 'DAY_CHANGED'; end if;
  update public.daily_plans set revision=revision+1,updated_at=clock_timestamp() where user_id=v_user and day=v_day;
  return public.daily_plan_state();
end;
$$;

notify pgrst, 'reload schema';
commit;
