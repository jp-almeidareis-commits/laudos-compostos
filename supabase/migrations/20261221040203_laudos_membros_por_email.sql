-- O administrador cadastra engenheiro e encarregados pelo e-mail de um login que já existe.
create or replace function public.laudo_adicionar_membro(p_email text, p_nome text, p_papel text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if coalesce(private.laudo_papel(),'') <> 'admin' then
    raise exception 'Só o administrador cadastra a equipe';
  end if;
  if p_papel not in ('admin','engenheiro','encarregado') then
    raise exception 'Papel inválido';
  end if;
  select u.id into v_id from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_id is null then
    return 'nao_encontrado';
  end if;
  insert into public.laudo_membros (user_id, nome, papel) values (v_id, p_nome, p_papel)
  on conflict (user_id) do update set nome = excluded.nome, papel = excluded.papel;
  return 'ok';
end $$;
revoke all on function public.laudo_adicionar_membro(text,text,text) from public, anon;
grant execute on function public.laudo_adicionar_membro(text,text,text) to authenticated;
