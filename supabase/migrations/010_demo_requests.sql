-- "Book a demo" requests from the public home page.
-- Written only by the server (service role) through /api/demo-request; there are no
-- policies, so browsers can neither read nor write it. View requests in Supabase Studio.

create table if not exists demo_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  phone text,
  institution text not null,
  role text,
  student_count text,
  message text,
  "createdAt" timestamptz not null default now()
);

create index if not exists demo_requests_created_at_idx on demo_requests ("createdAt" desc);

alter table demo_requests enable row level security;
revoke all on table demo_requests from anon, authenticated;
