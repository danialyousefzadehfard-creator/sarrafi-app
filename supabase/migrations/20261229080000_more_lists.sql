-- Two more kinds of rows: counted boxes and the trash.
alter table public.entries drop constraint entries_id_check;
alter table public.entries add constraint entries_id_check check (id ~ '^(trades|receipts|moves|people|settings|counts|trash)/[A-Za-z0-9]{1,40}$');
