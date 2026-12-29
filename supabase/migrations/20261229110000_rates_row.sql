-- Rates have a row of their own, 'rates/main', which versions before 16 leave alone.
alter table public.entries drop constraint entries_id_check;
alter table public.entries add constraint entries_id_check check (id ~ '^(trades|receipts|moves|people|settings|counts|trash|rates)/[A-Za-z0-9]{1,40}$');

-- As before, but a new account that has only fetched rates still counts as empty.
create or replace function public.join_staff(code text, name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare boss uuid;
begin
  if auth.uid() is null then raise exception 'not_allowed'; end if;
  -- Someone with a ledger or staff of their own would lose sight of it.
  if exists (select 1 from public.entries e where e.user_id = auth.uid() and e.data is not null and e.id !~ '^(settings|rates)/')
    or exists (select 1 from public.members m where m.owner = auth.uid() or m.member = auth.uid()) then raise exception 'has_ledger'; end if;
  delete from public.invites i where i.hash = encode(sha256(convert_to(upper(regexp_replace(join_staff.code, '[^0-9A-Fa-f]', '', 'g')), 'utf8')), 'hex')
    and i.expires > now() and i.owner <> auth.uid() returning i.owner into boss;
  if boss is null then raise exception 'bad_code'; end if;
  insert into public.members (member, owner, name) values (auth.uid(), boss, left(btrim(join_staff.name), 60));
  return boss;
end $$;
