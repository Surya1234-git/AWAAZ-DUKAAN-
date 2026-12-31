-- Run once in the Supabase SQL editor. The app uses the service-role key from the server only.

create table if not exists artisans (
  id text primary key,
  data jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists products (
  id text primary key,
  artisan_id text not null,
  status text not null,
  review_status text not null default 'ok',
  data jsonb not null,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists products_status_published on products (status, published_at desc);
create index if not exists products_artisan on products (artisan_id);

-- Shared rate limiter (works across serverless instances).
create table if not exists rate_hits (
  id bigint generated always as identity primary key,
  key text not null,
  ts timestamptz not null default now()
);
create index if not exists rate_hits_key_ts on rate_hits (key, ts desc);
alter table rate_hits enable row level security;

-- View / WhatsApp-tap counters (atomic increment through bump_stat).
create table if not exists product_stats (
  product_id text primary key,
  views bigint not null default 0,
  taps bigint not null default 0
);
alter table product_stats enable row level security;
create or replace function bump_stat(pid text, kind text) returns void language plpgsql as $$
begin
  insert into product_stats (product_id, views, taps)
  values (pid, case when kind = 'view' then 1 else 0 end, case when kind = 'tap' then 1 else 0 end)
  on conflict (product_id) do update set
    views = product_stats.views + case when kind = 'view' then 1 else 0 end,
    taps = product_stats.taps + case when kind = 'tap' then 1 else 0 end;
end $$;

-- Buyer reports ("report this listing").
create table if not exists reports (
  id text primary key,
  product_id text not null,
  status text not null default 'open',
  data jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists reports_status on reports (status, created_at desc);
alter table reports enable row level security;

-- Telegram link lookups.
create index if not exists artisans_tg_chat on artisans ((data->'tg'->>'chatId'));
create index if not exists artisans_tg_code on artisans ((data->'tg'->>'linkCode'));

-- Lock tables down: only the server (service role) may read or write.
alter table artisans enable row level security;
alter table products enable row level security;

-- Private bucket for product photos (served to the public only through /api/image/[id]).
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do nothing;
