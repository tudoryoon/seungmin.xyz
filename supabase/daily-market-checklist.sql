begin;

create table if not exists public.daily_market_checklists (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  revision bigint not null check (revision > 0),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 40),
  comment text not null check (char_length(comment) <= 4000),
  primary key (user_id, day)
);

alter table public.daily_market_checklists enable row level security;
revoke all on public.daily_market_checklists from public, anon, authenticated;

alter table public.daily_market_checklists add column if not exists image_path text;

create table if not exists public.notebook_routines (
  user_id uuid primary key references auth.users(id) on delete cascade,
  morning text[] not null,
  afternoon text[] not null
);
alter table public.notebook_routines enable row level security;
revoke all on public.notebook_routines from public, anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('market-checklist-images','market-checklist-images',false,5242880,
  array['image/jpeg','image/png','image/webp','image/gif','image/avif'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists market_checklist_images_read on storage.objects;
create policy market_checklist_images_read on storage.objects for select to authenticated
  using (bucket_id='market-checklist-images' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists market_checklist_images_insert on storage.objects;
create policy market_checklist_images_insert on storage.objects for insert to authenticated
  with check (bucket_id='market-checklist-images' and name ~ ('^' || (select auth.uid())::text || '/' ||
    ((now() at time zone 'Asia/Seoul')::date)::text || '/[a-f0-9-]{36}\.(jpg|png|webp|gif|avif)$'));
drop policy if exists market_checklist_images_delete on storage.objects;
create policy market_checklist_images_delete on storage.objects for delete to authenticated
  using (bucket_id='market-checklist-images' and (storage.foldername(name))[1]=(select auth.uid())::text
    and (storage.foldername(name))[2]=((now() at time zone 'Asia/Seoul')::date)::text);

-- Keep the RPC name and allow existing callers to omit the new optional input.
drop function if exists public.daily_market_checklist(date,bigint,jsonb,text);
create or replace function public.daily_market_checklist(
  p_day date, p_revision bigint default null, p_items jsonb default null, p_comment text default null,
  p_image_path text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_row public.daily_market_checklists;
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_ids text[] := '{}';
  v_note text;
  v_previous_item jsonb;
  v_image_path text;
  v_image_paths jsonb;
  v_previous_paths jsonb;
  v_image_prefix text;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_day is null then raise exception 'DAY_REQUIRED'; end if;
  v_image_prefix := '^' || v_user::text || '/' || p_day::text || '/[a-f0-9-]{36}\.(jpg|png|webp|gif|avif)$';

  if p_revision is not null then
    if p_day <> v_today then raise exception 'DAY_CHANGED'; end if;
    if p_revision < 0 or p_items is null or jsonb_typeof(p_items) <> 'array' or p_comment is null
      or char_length(p_comment) > 4000 or octet_length(p_items::text) > 200000 then
      raise exception 'INVALID_CHECKLIST';
    end if;
    if jsonb_array_length(p_items) > 40 then raise exception 'INVALID_CHECKLIST'; end if;
    if p_revision > 0 then
      select * into v_row from public.daily_market_checklists
        where user_id=v_user and day=p_day and revision=p_revision;
      if not found then raise exception 'CHECKLIST_CHANGED'; end if;
    end if;
    if p_image_path is not null and p_image_path <> '' then
      if p_image_path !~ v_image_prefix or
        not exists (select 1 from storage.objects where bucket_id='market-checklist-images' and name=p_image_path) then
        raise exception 'INVALID_CHECKLIST_IMAGE';
      end if;
    end if;

    for v_item in select value from jsonb_array_elements(p_items) loop
      if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'id') is distinct from 'string'
        or v_item->>'id' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
        or v_item->>'id' = any(v_ids) or jsonb_typeof(v_item->'title') is distinct from 'string'
        or char_length(btrim(v_item->>'title')) not between 1 and 120
        or jsonb_typeof(v_item->'checked') is distinct from 'boolean' then
        raise exception 'INVALID_CHECKLIST';
      end if;
      select item into v_previous_item from jsonb_array_elements(v_row.items) as previous(item)
        where item->>'id'=v_item->>'id';
      if v_item ? 'note' then
        if jsonb_typeof(v_item->'note') is distinct from 'string' or char_length(v_item->>'note') > 600 then
          raise exception 'INVALID_ITEM_NOTE';
        end if;
        v_note := v_item->>'note';
      else
        v_note := v_previous_item->>'note';
      end if;
      v_previous_paths := coalesce(v_previous_item->'image_paths',
        case when v_previous_item->>'image_path' is not null then jsonb_build_array(v_previous_item->>'image_path') end, '[]'::jsonb);
      v_image_paths := v_previous_paths;
      if v_item ? 'image_paths' then
        v_image_paths := v_item->'image_paths';
      elsif v_item ? 'image_path' then
        v_image_path := v_item->>'image_path';
        if jsonb_typeof(v_item->'image_path') not in ('string','null') then raise exception 'INVALID_CHECKLIST_IMAGE'; end if;
        -- Older clients may echo the first image. Keep any additional images.
        if v_image_path is distinct from v_previous_paths->>0 then
          v_image_paths := v_previous_paths - 0;
          if v_image_path is not null then v_image_paths := jsonb_build_array(v_image_path) || (v_image_paths - v_image_path); end if;
        end if;
      end if;
      if jsonb_typeof(v_image_paths) <> 'array' then raise exception 'INVALID_CHECKLIST_IMAGE'; end if;
      if jsonb_array_length(v_image_paths) > 3 then raise exception 'INVALID_CHECKLIST_IMAGE'; end if;
      if exists (
        select 1 from jsonb_array_elements(v_image_paths) as photos(path)
        where jsonb_typeof(path) <> 'string' or (path #>> '{}') !~ v_image_prefix
          or (not v_previous_paths @> jsonb_build_array(path) and not exists (
            select 1 from storage.objects where bucket_id='market-checklist-images' and name=path #>> '{}'
          ))
      ) or jsonb_array_length(v_image_paths) <> (
        select count(distinct path) from jsonb_array_elements(v_image_paths) as photos(path)
      ) then
        raise exception 'INVALID_CHECKLIST_IMAGE';
      end if;
      v_ids := array_append(v_ids, v_item->>'id');
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'id',v_item->>'id','title',btrim(v_item->>'title'),'checked',v_item->'checked',
        'note',coalesce(v_note,''),'image_paths',v_image_paths,'image_path',v_image_paths->>0
      ));
    end loop;

    if p_revision = 0 then
      insert into public.daily_market_checklists(user_id,day,revision,items,comment,image_path)
        values (v_user,p_day,1,v_items,p_comment,nullif(p_image_path,'')) on conflict do nothing returning * into v_row;
    else
      update public.daily_market_checklists set revision=revision+1,items=v_items,comment=p_comment,
        image_path=case when p_image_path is null then image_path else nullif(p_image_path,'') end
        where user_id=v_user and day=p_day and revision=p_revision returning * into v_row;
    end if;
    if not found then raise exception 'CHECKLIST_CHANGED'; end if;
    if p_day <> (clock_timestamp() at time zone 'Asia/Seoul')::date then raise exception 'DAY_CHANGED'; end if;
  else
    if p_items is not null or p_comment is not null or p_image_path is not null then raise exception 'INVALID_CHECKLIST'; end if;
    select * into v_row from public.daily_market_checklists where user_id=v_user and day=p_day;
    if not found and p_day = v_today then
      select items into v_items from public.daily_market_checklists
        where user_id=v_user and day<p_day order by day desc limit 1;
      if found then
        select coalesce(jsonb_agg(item || '{"checked":false,"note":"","image_path":null,"image_paths":[]}'::jsonb order by position), '[]'::jsonb) into v_items
          from jsonb_array_elements(v_items) with ordinality as previous(item,position);
      else
        select jsonb_agg(jsonb_build_object(
          'id','00000000-0000-4000-8000-' || lpad(position::text,12,'0'),'title',title,'checked',false,'note','','image_path',null,'image_paths','[]'::jsonb
        ) order by position) into v_items
        from unnest(array[
          '시장 Breadth','지수 이평 추이','물가 및 금리','네오클라우드 CDS, HY스프레드',
          '프론티어AI ARR','유동성 (바젤III)','속도조절 리스크','DRAM Spot 현물가'
        ]) with ordinality as defaults(title,position);
      end if;
    end if;
  end if;

  return jsonb_build_object('day',p_day,'today',v_today,'revision',coalesce(v_row.revision,0),
    'routine',(select jsonb_build_object('morning',morning,'afternoon',afternoon)
      from public.notebook_routines where user_id=v_user),
    'items',coalesce(v_row.items,v_items),'comment',coalesce(v_row.comment,''),'image_path',v_row.image_path);
end;
$$;

revoke all on function public.daily_market_checklist(date,bigint,jsonb,text,text) from public, anon;
grant execute on function public.daily_market_checklist(date,bigint,jsonb,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
