-- One row for each trade, receipt, move, customer and the settings of each user.
-- data is null once deleted, so that the user's other devices learn of the deletion.
create table public.entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^(trades|receipts|moves|people|settings)/[A-Za-z0-9]{1,40}$'),
  data jsonb check (data is null or (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 8192)),
  rev bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create unique index entries_rev on public.entries (user_id, rev);

-- rev counts up for each user in the order of saving. The lock makes a second device wait
-- until the first has saved, so a device that asks for "all after rev X" never misses a row.
create function public.entries_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  select coalesce(max(e.rev), 0) + 1 into new.rev from public.entries e where e.user_id = new.user_id;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function public.entries_stamp() from public, anon, authenticated;
create trigger entries_stamp before insert or update on public.entries for each row execute function public.entries_stamp();

-- Each user reaches only their own rows. Nobody can remove a row, only mark it deleted.
alter table public.entries enable row level security;
create policy "read own" on public.entries for select to authenticated using (user_id = (select auth.uid()));
create policy "add own" on public.entries for insert to authenticated with check (user_id = (select auth.uid()));
create policy "change own" on public.entries for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.entries from public, anon, authenticated;
grant select, insert, update on public.entries to authenticated;
