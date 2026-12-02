begin;

-- Apply after daily-periods.sql. A carried task keeps its original row and date.
create or replace function public.daily_plan_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_day date := (v_now at time zone 'Asia/Seoul')::date;
  v_start timestamptz := v_day::timestamp at time zone 'Asia/Seoul';
  v_end timestamptz := (v_day + 1)::timestamp at time zone 'Asia/Seoul';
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
    'day',v_day,'server_now',v_now,'ends_at',v_end,
    'revision',coalesce((select revision from public.daily_plans where user_id=v_user and day=v_day),0),
    'level',1+(select count(*) from public.daily_rewards where user_id=v_user and day<v_day and settled_at is not null),
    'awarded',false,'reward_policy','kst_midnight','period_policy','kst_noon',
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'note',note,'period',case
      when period='am' and coalesce(completed_at,v_now) >= (day+time '12:00') at time zone 'Asia/Seoul' then 'pm'
      else period end,'completed',completed_at is not null) order by position,id)
      from public.daily_tasks where user_id=v_user and day=v_day),'[]'::jsonb),
    'carried_tasks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'day',day,'title',title,'note',note,'completed',completed_at is not null,'updated_at',updated_at
    ) order by day,position,id)
      from public.daily_tasks where user_id=v_user and day<v_day
        and (completed_at is null or (completed_at>=v_start and completed_at<v_end))),'[]'::jsonb)
  );
end;
$$;

create or replace function public.daily_check_carried_task(
  p_day date, p_task_day date, p_task_id uuid, p_completed boolean, p_updated_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_day date := (v_now at time zone 'Asia/Seoul')::date;
  v_state jsonb;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_day is distinct from v_day then raise exception 'DAY_CHANGED'; end if;
  if p_task_day is null or p_task_day>=v_day or p_completed is null then raise exception 'INVALID_TASKS'; end if;

  update public.daily_tasks
    set completed_at=case when p_completed then v_now else null end,
        updated_at=greatest(v_now, updated_at + interval '1 microsecond')
    where user_id=v_user and day=p_task_day and id=p_task_id and updated_at=p_updated_at
      and (completed_at is null or (completed_at at time zone 'Asia/Seoul')::date=v_day);
  if not found then raise exception 'PLAN_CHANGED'; end if;

  v_state := public.daily_plan_state();
  if v_state->>'day' is distinct from v_day::text then raise exception 'DAY_CHANGED'; end if;
  return v_state;
end;
$$;

revoke all on function public.daily_check_carried_task(date,date,uuid,boolean,timestamptz) from public, anon;
grant execute on function public.daily_check_carried_task(date,date,uuid,boolean,timestamptz) to authenticated;
notify pgrst, 'reload schema';
commit;
