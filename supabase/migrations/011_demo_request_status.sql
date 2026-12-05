-- Follow-up tracking for "Book a demo" requests (admin page /admin/demo-requests).

alter table demo_requests
  add column if not exists status text not null default 'new',
  add column if not exists notes text,
  add column if not exists "updatedAt" timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'demo_requests_status_check') then
    alter table demo_requests
      add constraint demo_requests_status_check
      check (status in ('new', 'contacted', 'demo_done', 'won', 'lost'));
  end if;
end $$;

create index if not exists demo_requests_status_idx on demo_requests (status);
