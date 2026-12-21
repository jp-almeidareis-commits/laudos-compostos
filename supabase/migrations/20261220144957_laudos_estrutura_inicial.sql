-- Laudos da Compostos: tabelas próprias, separadas de qualquer outra tabela do projeto.
create schema if not exists private;

create table public.laudo_membros (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  papel text not null check (papel in ('admin','engenheiro','encarregado')),
  criado_em timestamptz not null default now()
);
alter table public.laudo_membros enable row level security;

create or replace function private.laudo_papel()
returns text language sql stable security definer set search_path = '' as $$
  select m.papel from public.laudo_membros m where m.user_id = (select auth.uid());
$$;
revoke all on function private.laudo_papel() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.laudo_papel() to authenticated;

create policy membros_ver on public.laudo_membros for select to authenticated
  using ((select private.laudo_papel()) is not null);
create policy membros_admin on public.laudo_membros for all to authenticated
  using ((select private.laudo_papel()) = 'admin') with check ((select private.laudo_papel()) = 'admin');

create table public.laudo_postos (
  id bigint generated always as identity primary key,
  razao_social text not null,
  nome_curto text,
  cnpj text,
  logradouro text, numero text, bairro text, municipio text, uf text, cep text,
  bandeira text,
  ficha jsonb not null default '{"tanques":[],"bombas":[],"filtros":[]}'::jsonb,
  obs text,
  atualizado_em timestamptz not null default now(),
  criado_em timestamptz not null default now()
);
create unique index laudo_postos_cnpj_idx on public.laudo_postos (cnpj) where cnpj is not null;

create table public.laudo_servicos (
  id bigint generated always as identity primary key,
  posto_id bigint not null references public.laudo_postos(id) on delete restrict,
  tipo text not null default 'integridade',
  status text not null default 'campo' check (status in ('campo','conferencia','aprovado','emitido','cancelado')),
  data_vistoria date,
  data_emissao date,
  cidade_emissao text,
  art text,
  os_erp text,
  respostas jsonb not null default '{}'::jsonb,
  ficha_campo jsonb,
  analise jsonb,
  decisoes jsonb not null default '{}'::jsonb,
  pendencias jsonb not null default '[]'::jsonb,
  criado_por uuid references auth.users(id) default auth.uid(),
  aprovado_por uuid references auth.users(id),
  aprovado_em timestamptz,
  atualizado_em timestamptz not null default now(),
  criado_em timestamptz not null default now()
);
create index laudo_servicos_posto_idx on public.laudo_servicos (posto_id);
create index laudo_servicos_status_idx on public.laudo_servicos (status);

create table public.laudo_arquivos (
  id bigint generated always as identity primary key,
  servico_id bigint not null references public.laudo_servicos(id) on delete cascade,
  tipo text not null check (tipo in ('foto','documento')),
  item text,
  caminho text not null unique,
  nome_original text,
  tirada_em timestamptz,
  anexar boolean not null default false,
  ordem int not null default 0,
  obs text,
  enviado_por uuid references auth.users(id) default auth.uid(),
  criado_em timestamptz not null default now()
);
create index laudo_arquivos_servico_idx on public.laudo_arquivos (servico_id, item);

alter table public.laudo_postos enable row level security;
alter table public.laudo_servicos enable row level security;
alter table public.laudo_arquivos enable row level security;

create policy postos_membros on public.laudo_postos for all to authenticated
  using ((select private.laudo_papel()) is not null) with check ((select private.laudo_papel()) is not null);
create policy servicos_membros on public.laudo_servicos for all to authenticated
  using ((select private.laudo_papel()) is not null) with check ((select private.laudo_papel()) is not null);
create policy arquivos_membros on public.laudo_arquivos for all to authenticated
  using ((select private.laudo_papel()) is not null) with check ((select private.laudo_papel()) is not null);

-- só engenheiro ou admin aprovam
create or replace function private.laudo_trava_aprovacao()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('aprovado','emitido') and old.status is distinct from new.status
     and coalesce(private.laudo_papel(),'') not in ('engenheiro','admin') then
    raise exception 'Só o engenheiro aprova o laudo';
  end if;
  if new.status = 'aprovado' and old.status is distinct from new.status then
    new.aprovado_por := (select auth.uid());
    new.aprovado_em := now();
  end if;
  new.atualizado_em := now();
  return new;
end $$;
create trigger laudo_servicos_aprovacao before update on public.laudo_servicos
  for each row execute function private.laudo_trava_aprovacao();

create or replace function private.laudo_toca_atualizado()
returns trigger language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end $$;
create trigger laudo_postos_atualizado before update on public.laudo_postos
  for each row execute function private.laudo_toca_atualizado();

-- fotos e PDFs num bucket privado
insert into storage.buckets (id, name, public, file_size_limit)
values ('laudos','laudos', false, 52428800)
on conflict (id) do nothing;

create policy laudos_storage_ler on storage.objects for select to authenticated
  using (bucket_id = 'laudos' and (select private.laudo_papel()) is not null);
create policy laudos_storage_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'laudos' and (select private.laudo_papel()) is not null);
create policy laudos_storage_trocar on storage.objects for update to authenticated
  using (bucket_id = 'laudos' and (select private.laudo_papel()) is not null);
create policy laudos_storage_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'laudos' and (select private.laudo_papel()) in ('admin','engenheiro'));

-- o primeiro usuário do projeto entra como administrador
insert into public.laudo_membros (user_id, nome, papel)
select id, 'Administrador', 'admin' from auth.users order by created_at limit 1
on conflict do nothing;
