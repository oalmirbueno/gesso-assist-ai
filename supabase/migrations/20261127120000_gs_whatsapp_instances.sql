-- ============ GS GESSO: números de WhatsApp por vendedor ============
-- Cada linha é um número (instância da Evolution ou número oficial da Meta)
-- ligado a um vendedor. Todos usam a mesma automação do n8n e a mesma base:
-- a conversa continua identificada por provider_instance + remote_jid.

create table if not exists public.gs_whatsapp_instances (
  id uuid primary key default gen_random_uuid(),
  instance_name text not null unique,
  label text not null,
  channel text not null default 'evolution' check (channel in ('evolution', 'meta_cloud')),
  seller_id uuid references public.gs_sellers(id) on delete set null,
  phone text,
  state text not null default 'desconectado',
  state_raw text,
  last_state_at timestamptz,
  last_connected_at timestamptz,
  webhook_url text,
  note text,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_gs_instances_seller on public.gs_whatsapp_instances(seller_id);
create index if not exists idx_gs_instances_phone on public.gs_whatsapp_instances(phone);

create trigger gs_instances_updated before update on public.gs_whatsapp_instances
  for each row execute function public.set_updated_at();

alter table public.gs_whatsapp_instances enable row level security;

-- Leitura para quem está logado; escrita só pelo servidor (service role).
create policy gs_whatsapp_instances_sel on public.gs_whatsapp_instances
  for select to authenticated using (true);

alter publication supabase_realtime add table public.gs_whatsapp_instances;
