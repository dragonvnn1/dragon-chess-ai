begin;
create function public.dragon_void_match(p_game uuid, p_actor uuid, p_reason text)
returns public.games
language plpgsql security invoker set search_path='' as $$
declare
  game public.games;
begin
  if not exists (
    select 1 from public.user_roles r join public.profiles p on p.id=r.user_id
    where r.user_id=p_actor and r.role='owner' and not p.locked
  ) then
    raise exception 'Cần quyền Owner.';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 200 then
    raise exception 'Lý do hủy phải từ 1 đến 200 ký tự.';
  end if;
  update public.games
    set status='finished', result=null, reason='voided', draw_by=null, revision=revision+1
    where id=p_game and status='active'
    returning * into game;
  if not found then
    raise exception 'Chỉ có thể hủy trận đang diễn ra.';
  end if;
  insert into public.dragon_admin_log(actor,action,details)
    values(p_actor,'admin_void_match',jsonb_build_object('game_id',p_game,'reason',btrim(p_reason)));
  return game;
end;
$$;
revoke all on function public.dragon_void_match(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.dragon_void_match(uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
