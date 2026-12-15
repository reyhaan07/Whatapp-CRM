-- Schema for the WhatsApp listing bot (Postgres / Supabase).
-- Each row keeps the app's object in a jsonb "data" column; the columns we filter or sort on are real columns.
create table if not exists sessions (
  phone       text primary key,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);
create table if not exists listings (
  slug        text primary key,
  owner_phone text not null,
  status      text not null,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists listings_owner_idx  on listings (owner_phone, created_at desc);
create index if not exists listings_status_idx on listings (status, created_at desc);
create table if not exists leads (
  id          uuid primary key,
  slug        text not null references listings (slug) on delete cascade,
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists leads_slug_idx on leads (slug, created_at desc);
-- WhatsApp may deliver the same message more than once; we remember IDs for 7 days.
create table if not exists processed_messages (
  id          text primary key,
  created_at  timestamptz not null default now()
);
create index if not exists processed_messages_created_idx on processed_messages (created_at);
-- Last time each owner messaged us: decides free-form text vs template (24-hour window).
create table if not exists contacts (
  phone           text primary key,
  name            text,
  last_inbound_at timestamptz not null
);
create table if not exists photos (
  id          uuid primary key default gen_random_uuid(),
  mime        text not null,
  size        integer not null,
  bytes       bytea not null,
  created_at  timestamptz not null default now()
);
-- Lock tables against Supabase's public REST API (anon/authenticated keys). The app connects as the table owner.
alter table sessions           enable row level security;
alter table listings           enable row level security;
alter table leads              enable row level security;
alter table processed_messages enable row level security;
alter table contacts           enable row level security;
alter table photos             enable row level security;
