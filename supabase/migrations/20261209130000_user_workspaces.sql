create table if not exists public.user_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_workspaces enable row level security;

create policy "Users read their own workspace"
  on public.user_workspaces for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users create their own workspace"
  on public.user_workspaces for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users update their own workspace"
  on public.user_workspaces for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public)
values ('meridian-media', 'meridian-media', false)
on conflict (id) do update set public = false;

create table if not exists public.media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  name text not null,
  folder_path text not null default '',
  kind text not null check (kind in ('video', 'document')),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  duration_seconds double precision,
  status text not null default 'pending' check (status in ('pending', 'uploaded')),
  created_at timestamptz not null default now()
);

create index if not exists media_items_user_created_idx
  on public.media_items (user_id, created_at desc);

create index if not exists media_items_user_status_idx
  on public.media_items (user_id, status);

alter table public.media_items enable row level security;

create policy "Users list their own media"
  on public.media_items for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users delete their own media metadata"
  on public.media_items for delete to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.reserve_media_upload(
  p_name text,
  p_folder_path text,
  p_mime_type text,
  p_size_bytes bigint,
  p_duration_seconds double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_name text;
  v_folder text;
  v_path text;
  v_used bigint;
  v_limit constant bigint := 12884901888;
begin
  if v_user_id is null then
    raise exception 'Sign in before uploading.';
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'File size must be greater than zero.';
  end if;

  v_name := regexp_replace(coalesce(p_name, ''), '[/\\]', '_', 'g');
  v_name := regexp_replace(v_name, '[[:cntrl:]]', '', 'g');
  if v_name = '' or length(v_name) > 240 then
    raise exception 'File name is empty or too long.';
  end if;
  v_folder := left(regexp_replace(coalesce(p_folder_path, ''), '[[:cntrl:]]', '', 'g'), 500);
  v_path := v_user_id::text || '/' || v_id::text || '/' || v_name;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));
  update public.media_items mi
    set status = 'uploaded'
    where mi.user_id = v_user_id
      and mi.status = 'pending'
      and mi.created_at < now() - interval '24 hours'
      and exists (
        select 1 from storage.objects so
          where so.bucket_id = 'meridian-media'
            and so.name = mi.storage_path
      );
  delete from public.media_items
    where user_id = v_user_id
      and status = 'pending'
      and created_at < now() - interval '24 hours';

  select coalesce(sum(size_bytes), 0)
    into v_used
    from public.media_items
    where user_id = v_user_id;

  if v_used + p_size_bytes > v_limit then
    raise exception 'This upload exceeds your 12 GiB storage allowance.';
  end if;

  insert into public.media_items (
    id, user_id, storage_path, name, folder_path, kind, mime_type,
    size_bytes, duration_seconds, status
  ) values (
    v_id, v_user_id, v_path, v_name, v_folder,
    case when lower(p_mime_type) like 'video/%' then 'video' else 'document' end,
    coalesce(nullif(p_mime_type, ''), 'application/octet-stream'),
    p_size_bytes, p_duration_seconds, 'pending'
  );

  return jsonb_build_object('id', v_id, 'storage_path', v_path);
end;
$$;

create or replace function public.complete_media_upload(p_media_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_item public.media_items%rowtype;
  v_size bigint;
begin
  select * into v_item
    from public.media_items
    where id = p_media_id and user_id = auth.uid() and status = 'pending'
    for update;
  if not found then
    raise exception 'Upload reservation not found.';
  end if;

  select coalesce(
    nullif(metadata->>'size', '')::bigint,
    nullif(metadata->>'contentLength', '')::bigint,
    -1
  ) into v_size
    from storage.objects
    where bucket_id = 'meridian-media' and name = v_item.storage_path;

  if not found or v_size <> v_item.size_bytes then
    raise exception 'Uploaded object size does not match its reservation.';
  end if;

  update public.media_items set status = 'uploaded' where id = v_item.id;
  return jsonb_build_object('id', v_item.id, 'status', 'uploaded');
end;
$$;

create or replace function public.cancel_media_upload(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_path text;
begin
  select storage_path into v_path
    from public.media_items
    where id = p_media_id and user_id = auth.uid() and status = 'pending'
    for update;
  if not found then
    return;
  end if;
  if exists (
    select 1 from storage.objects
      where bucket_id = 'meridian-media' and name = v_path
  ) then
    raise exception 'Remove the uploaded object before cancelling its reservation.';
  end if;
  delete from public.media_items where id = p_media_id and user_id = auth.uid();
end;
$$;

create or replace function public.forget_deleted_media(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_path text;
begin
  select storage_path into v_path
    from public.media_items
    where id = p_media_id and user_id = auth.uid()
    for update;
  if not found then
    return;
  end if;
  if exists (
    select 1 from storage.objects
      where bucket_id = 'meridian-media' and name = v_path
  ) then
    raise exception 'Remove the object through Storage before deleting its metadata.';
  end if;
  delete from public.media_items where id = p_media_id and user_id = auth.uid();
end;
$$;

revoke all on function public.reserve_media_upload(text, text, text, bigint, double precision) from public;
revoke all on function public.complete_media_upload(uuid) from public;
revoke all on function public.cancel_media_upload(uuid) from public;
revoke all on function public.forget_deleted_media(uuid) from public;
grant execute on function public.reserve_media_upload(text, text, text, bigint, double precision) to authenticated;
grant execute on function public.complete_media_upload(uuid) to authenticated;
grant execute on function public.cancel_media_upload(uuid) to authenticated;
grant execute on function public.forget_deleted_media(uuid) to authenticated;

create policy "Users read their own private media"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'meridian-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Users upload reserved private media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'meridian-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1
        from public.media_items mi
        where mi.user_id = (select auth.uid())
          and mi.storage_path = name
          and mi.status = 'pending'
          and mi.size_bytes = coalesce(
            nullif(metadata->>'size', '')::bigint,
            nullif(metadata->>'contentLength', '')::bigint,
            -1
          )
    )
  );

create policy "Users delete their own private media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'meridian-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
