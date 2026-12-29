-- Staff. A member writes into the owner's ledger but reads back only what they wrote: the
-- database itself withholds the rest, so costs, boxes and profit cannot be worked out.
create table public.members (
  member uuid primary key references auth.users (id) on delete cascade,
  owner uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  check (member <> owner)
);
create index members_owner on public.members (owner);
alter table public.members enable row level security;
create policy "see own membership" on public.members for select to authenticated using (member = (select auth.uid()) or owner = (select auth.uid()));
create policy "end membership" on public.members for delete to authenticated using (member = (select auth.uid()) or owner = (select auth.uid()));
revoke all on public.members from public, anon, authenticated;
grant select, delete on public.members to authenticated;

-- Reached only through the functions below. A code works once, for a day; only its hash is kept.
create table public.invites (
  hash text primary key,
  owner uuid not null references auth.users (id) on delete cascade,
  expires timestamptz not null default now() + interval '1 day'
);
create index invites_owner on public.invites (owner);
alter table public.invites enable row level security;
revoke all on public.invites from public, anon, authenticated;

-- Who wrote a row. Empty on older rows, which are all the owner's.
alter table public.entries add column author uuid default auth.uid();

-- rev must count all of the owner's rows, also those the writer cannot read. The author is set
-- here, from who is signed in, and never changes afterwards.
create or replace function public.entries_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  select coalesce(max(e.rev), 0) + 1 into new.rev from public.entries e where e.user_id = new.user_id;
  new.updated_at := now();
  if tg_op = 'INSERT' then new.author := auth.uid(); else new.author := old.author; end if;
  return new;
end $$;
revoke execute on function public.entries_stamp() from public, anon, authenticated;

create policy "staff read what they wrote" on public.entries for select to authenticated
  using (author = (select auth.uid()) and exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner = user_id));
create policy "staff add" on public.entries for insert to authenticated
  with check (author = (select auth.uid()) and id ~ '^(trades|receipts|trash)/' and exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner = user_id));
create policy "staff change what they wrote" on public.entries for update to authenticated
  using (author = (select auth.uid()) and exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner = user_id))
  with check (author = (select auth.uid()) and id ~ '^(trades|receipts|trash)/' and exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner = user_id));

create function public.invite_staff() returns text
language plpgsql security definer set search_path = '' as $$
declare code text := upper(encode(extensions.gen_random_bytes(6), 'hex'));
begin
  if auth.uid() is null or exists (select 1 from public.members where member = auth.uid()) then raise exception 'not_allowed'; end if;
  delete from public.invites where owner = auth.uid() or expires < now();
  insert into public.invites (hash, owner) values (encode(sha256(convert_to(code, 'utf8')), 'hex'), auth.uid());
  return code;
end $$;

create function public.join_staff(code text, name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare boss uuid;
begin
  if auth.uid() is null then raise exception 'not_allowed'; end if;
  -- Someone with a ledger or staff of their own would lose sight of it.
  if exists (select 1 from public.entries e where e.user_id = auth.uid() and e.data is not null and e.id not like 'settings/%')
    or exists (select 1 from public.members m where m.owner = auth.uid() or m.member = auth.uid()) then raise exception 'has_ledger'; end if;
  delete from public.invites i where i.hash = encode(sha256(convert_to(upper(regexp_replace(join_staff.code, '[^0-9A-Fa-f]', '', 'g')), 'utf8')), 'hex')
    and i.expires > now() and i.owner <> auth.uid() returning i.owner into boss;
  if boss is null then raise exception 'bad_code'; end if;
  insert into public.members (member, owner, name) values (auth.uid(), boss, left(btrim(join_staff.name), 60));
  return boss;
end $$;

-- Customer names only, so that staff can pick them: no phones, notes or debts.
create function public.staff_names() returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct coalesce(e.data ->> 'name', e.data ->> 'customer') from public.entries e
  join public.members m on m.owner = e.user_id and m.member = auth.uid()
  where e.data is not null and e.id ~ '^(people|trades|receipts)/' and coalesce(e.data ->> 'name', e.data ->> 'customer', '') <> ''
$$;
revoke execute on function public.invite_staff(), public.join_staff(text, text), public.staff_names() from public, anon;
grant execute on function public.invite_staff(), public.join_staff(text, text), public.staff_names() to authenticated;

-- A recovery code instead of an email: the user keeps the code, the server only its hash.
create table public.recovery (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.recovery enable row level security;
create policy "see own" on public.recovery for select to authenticated using (user_id = (select auth.uid()));
create policy "add own" on public.recovery for insert to authenticated with check (user_id = (select auth.uid()));
create policy "change own" on public.recovery for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.recovery from public, anon, authenticated;
grant select (user_id, created_at), insert (user_id, hash, created_at), update (user_id, hash, created_at) on public.recovery to authenticated;

-- For the "recover" function only. The second one uses up the code and ends every session.
create function public.recovery_user(p_email text, p_hash text) returns uuid
language sql stable security definer set search_path = '' as $$
  select r.user_id from public.recovery r join auth.users u on u.id = r.user_id where lower(u.email) = lower(p_email) and r.hash = p_hash
$$;
create function public.recovery_done(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.recovery where user_id = p_user;
  delete from auth.sessions where user_id = p_user;
$$;
revoke execute on function public.recovery_user(text, text), public.recovery_done(uuid) from public, anon, authenticated;
grant execute on function public.recovery_user(text, text), public.recovery_done(uuid) to service_role;

-- Pictures of receipts: a private bucket with one folder for each ledger.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('photos', 'photos', false, 1048576, array['image/jpeg']);
create policy "photos: read" on storage.objects for select to authenticated using (bucket_id = 'photos' and ((storage.foldername(name))[1] = (select auth.uid())::text
  or (owner_id = (select auth.uid())::text and exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner::text = (storage.foldername(objects.name))[1]))));
create policy "photos: add" on storage.objects for insert to authenticated with check (bucket_id = 'photos' and ((storage.foldername(name))[1] = (select auth.uid())::text
  or exists (select 1 from public.members m where m.member = (select auth.uid()) and m.owner::text = (storage.foldername(objects.name))[1])));
create policy "photos: remove" on storage.objects for delete to authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
