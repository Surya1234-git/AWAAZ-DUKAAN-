-- Orders, payments, refunds, shipments, complaints, notifications and audit trail.
-- Run AFTER schema.sql, once, in the Supabase SQL editor. Safe to re-run (everything is "if not exists" / "or replace").
-- Existing tables and data are not touched. The app uses the service-role key from the server only.
--
-- Same shape as the existing tables: key columns for filtering + a jsonb `data` document.
-- Money inside `data` is always integer paise. `version` is an optimistic-concurrency counter.

create table if not exists buyers (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  data jsonb not null
);

create table if not exists seller_settings (
  id text primary key references artisans(id), version int not null default 1, created_at timestamptz not null default now(),
  data jsonb not null
);

-- No foreign key to products on purpose: a product can be deleted permanently, but an order keeps its own snapshot.
create table if not exists product_settings (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  data jsonb not null
);

create table if not exists orders (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  buyer_id text not null references buyers(id),
  artisan_id text not null references artisans(id),
  status text not null,
  payment_status text not null,
  data jsonb not null
);
create index if not exists orders_buyer on orders (buyer_id, created_at desc);
create index if not exists orders_artisan on orders (artisan_id, created_at desc);
create index if not exists orders_status on orders (status);
create index if not exists orders_payment_status on orders (payment_status);

create table if not exists order_history (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  data jsonb not null
);
create index if not exists order_history_order on order_history (order_id, created_at);

create table if not exists payments (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  status text not null,
  gateway_ref text,
  data jsonb not null
);
create index if not exists payments_order on payments (order_id);
-- A gateway payment id can only ever be recorded once.
create unique index if not exists payments_gateway_payment_unique on payments ((data->>'gatewayPaymentId')) where data->>'gatewayPaymentId' is not null;

create table if not exists refunds (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  status text not null,
  data jsonb not null
);
create index if not exists refunds_order on refunds (order_id);
create index if not exists refunds_status on refunds (status);

create table if not exists settlements (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  artisan_id text not null references artisans(id),
  status text not null,
  data jsonb not null
);
create index if not exists settlements_artisan on settlements (artisan_id, status);

create table if not exists shipments (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  artisan_id text not null references artisans(id),
  awb text not null,
  status text not null,
  data jsonb not null
);
create index if not exists shipments_order on shipments (order_id);
create index if not exists shipments_awb on shipments (awb);

create table if not exists tracking_events (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text not null references orders(id),
  shipment_id text not null references shipments(id),
  data jsonb not null
);
create index if not exists tracking_events_order on tracking_events (order_id, created_at);

create table if not exists complaints (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  order_id text references orders(id),
  buyer_id text not null references buyers(id),
  artisan_id text references artisans(id),
  status text not null,
  data jsonb not null
);
create index if not exists complaints_buyer on complaints (buyer_id, created_at desc);
create index if not exists complaints_artisan on complaints (artisan_id, created_at desc);
create index if not exists complaints_order on complaints (order_id);
create index if not exists complaints_status on complaints (status, created_at desc);

create table if not exists complaint_messages (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  complaint_id text not null references complaints(id),
  data jsonb not null
);
create index if not exists complaint_messages_c on complaint_messages (complaint_id, created_at);

create table if not exists complaint_evidence (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  complaint_id text not null references complaints(id),
  data jsonb not null
);
create index if not exists complaint_evidence_c on complaint_evidence (complaint_id);

create table if not exists complaint_resolutions (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  complaint_id text not null references complaints(id),
  data jsonb not null
);
create index if not exists complaint_resolutions_c on complaint_resolutions (complaint_id);

create table if not exists notifications (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  recipient_type text not null,
  recipient_id text not null,
  data jsonb not null
);
create index if not exists notifications_recipient on notifications (recipient_type, recipient_id, created_at desc);

-- Append-only audit trail (hash-chained in the application). The id is "<subject>_<seq>", so two writers cannot take the same slot.
create table if not exists audit_logs (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  subject text not null,
  data jsonb not null
);
create index if not exists audit_logs_subject on audit_logs (subject, created_at);
create or replace function audit_logs_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
drop trigger if exists audit_logs_no_update on audit_logs;
create trigger audit_logs_no_update before update or delete on audit_logs for each row execute function audit_logs_immutable();

-- Idempotency keys: webhook event ids, UPI references, etc.
create table if not exists dedupe (
  id text primary key, version int not null default 1, created_at timestamptz not null default now(),
  data jsonb not null
);

-- Everything above is private to the server (service role). No policies = no access for the public API keys.
do $$
declare t text;
begin
  foreach t in array array['buyers','seller_settings','product_settings','orders','order_history','payments','refunds','settlements','shipments','tracking_events','complaints','complaint_messages','complaint_evidence','complaint_resolutions','notifications','audit_logs','dedupe']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- All-or-nothing writes. ops = [{kind:'insert'|'cas', table, expected, row}]. A failed insert or a stale version aborts everything.
create or replace function commerce_batch(ops jsonb) returns void language plpgsql as $$
declare
  op jsonb; tbl text; n int; setlist text;
  allowed text[] := array['buyers','seller_settings','product_settings','orders','order_history','payments','refunds','settlements','shipments','tracking_events','complaints','complaint_messages','complaint_evidence','complaint_resolutions','notifications','audit_logs','dedupe'];
begin
  for op in select * from jsonb_array_elements(ops) loop
    tbl := op->>'table';
    if not (tbl = any(allowed)) then raise exception 'bad table %', tbl; end if;
    if op->>'kind' = 'insert' then
      begin
        execute format('insert into %I select * from jsonb_populate_record(null::%I, $1)', tbl, tbl) using op->'row';
      exception when unique_violation then
        raise exception 'conflict: % % already exists', tbl, op->'row'->>'id';
      end;
    elsif op->>'kind' = 'cas' then
      select string_agg(format('%I = r.%I', column_name, column_name), ', ') into setlist
        from information_schema.columns
       where table_schema = current_schema() and table_name = tbl and column_name not in ('id', 'created_at');
      execute format('update %I t set %s from jsonb_populate_record(null::%I, $1) r where t.id = r.id and t.version = $2', tbl, setlist, tbl)
        using op->'row', (op->>'expected')::int;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'conflict: % % changed', tbl, op->'row'->>'id'; end if;
    else
      raise exception 'bad op %', op->>'kind';
    end if;
  end loop;
end $$;
revoke all on function commerce_batch(jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function commerce_batch(jsonb) to service_role; end if;
end $$;

-- Private bucket for complaint evidence, package photos and order photo snapshots (never public).
insert into storage.buckets (id, name, public) values ('evidence', 'evidence', false) on conflict (id) do nothing;
