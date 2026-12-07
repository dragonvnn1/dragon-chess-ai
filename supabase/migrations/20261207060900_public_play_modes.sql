begin;
alter table public.games drop constraint games_mode_check,
 add constraint games_mode_check check(mode in ('classic','friendly','owner_ai','full_ai'));
alter table public.game_invites drop constraint game_invites_mode_check,
 add constraint game_invites_mode_check check(mode in ('classic','friendly','owner_ai','full_ai'));
create or replace function public.dragon_join(p_code uuid,p_actor uuid,p_confirm boolean)
returns public.games language plpgsql security invoker set search_path='' as $$
declare i public.game_invites; g public.games;
begin
 select * into strict i from public.game_invites where id=p_code for update;
 if p_actor=i.sender_id or (i.recipient_id is not null and i.recipient_id<>p_actor) then raise exception 'Phòng không khả dụng.'; end if;
 if i.status='accepted' and i.recipient_id=p_actor then
   select * into strict g from public.games where id=i.game_id;
   return g;
 end if;
 if i.status<>'pending' or i.created_at < now()-interval '1 day' then raise exception 'Phòng đã hết hạn hoặc đã đóng.'; end if;
 if i.mode='full_ai' and p_confirm is distinct from true then raise exception 'Cần đồng ý chế độ AI trước khi vào phòng.'; end if;
 if i.mode='owner_ai' and not exists(select 1 from public.user_roles where user_id=i.sender_id and role='owner') then raise exception 'Phòng Owner AI không còn khả dụng.'; end if;
 if exists(select 1 from public.profiles where locked and id in(i.sender_id,p_actor)) then raise exception 'Tài khoản đã bị khóa.'; end if;
 insert into public.games(white_id,black_id,mode,minutes,white_ms,black_ms)
 values(case when i.white_host then i.sender_id else p_actor end,case when i.white_host then p_actor else i.sender_id end,i.mode,i.minutes,i.minutes*60000,i.minutes*60000) returning * into g;
 if i.mode in ('owner_ai','full_ai') then
   insert into public.ai_consents(game_id,user_id) values(g.id,i.sender_id);
 end if;
 if i.mode='full_ai' then
   insert into public.ai_consents(game_id,user_id) values(g.id,p_actor);
 end if;
 update public.game_invites set recipient_id=p_actor,status='accepted',game_id=g.id where id=i.id;
 return g;
end $$;
notify pgrst,'reload schema';
commit;
