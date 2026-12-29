-- Saving a code goes through a function, so the hash never has to be readable.
create function public.set_recovery(p_hash text) returns void
language sql security definer set search_path = '' as $$
  insert into public.recovery (user_id, hash) values (auth.uid(), p_hash) on conflict (user_id) do update set hash = excluded.hash, created_at = now()
$$;
revoke execute on function public.set_recovery(text) from public, anon;
grant execute on function public.set_recovery(text) to authenticated;
drop policy "add own" on public.recovery;
drop policy "change own" on public.recovery;
revoke all on public.recovery from authenticated;
grant select (user_id, created_at) on public.recovery to authenticated;
