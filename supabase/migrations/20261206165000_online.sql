begin;
alter table public.profiles add column avatar_url text check (char_length(avatar_url)<=500), add column locked boolean not null default false, add column last_seen timestamptz;
alter table public.games
  add column status text not null default 'active' check(status in ('active','finished')),
  add column minutes integer not null default 10 check(minutes in (1,3,5,10,15,30)),
  add column white_ms integer not null default 600000,
  add column black_ms integer not null default 600000,
  add column turn_at timestamptz not null default clock_timestamp(),
  add column revision integer not null default 0,
  add column result text check(result in ('1-0','0-1','1/2-1/2')),
  add column reason text,
  add column draw_by uuid,
  add column fen text;
alter table public.game_invites alter column recipient_id drop not null,
  add column white_host boolean not null default true,
  add column minutes integer not null default 10 check(minutes in (1,3,5,10,15,30)),
  add column game_id uuid references public.games;
create table public.dragon_friends (
  sender uuid references public.profiles on delete cascade,
  recipient uuid references public.profiles on delete cascade,
  accepted boolean not null default false,
  primary key(sender,recipient),
  check(sender<>recipient)
);
create unique index dragon_friend_pair on public.dragon_friends(least(sender,recipient),greatest(sender,recipient));
create table public.dragon_admin_log (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null,
  action text not null,
  details jsonb not null,
  created_at timestamptz not null default now()
);
create table public.dragon_settings (
  id boolean primary key default true check(id),
  announcement text not null default '' check(char_length(announcement)<=300)
);
insert into public.dragon_settings default values;
alter table public.dragon_settings enable row level security;
alter table public.dragon_friends enable row level security;
alter table public.dragon_admin_log enable row level security;
create policy dragon_settings_read on public.dragon_settings for select to anon,authenticated using(true);
create policy dragon_friend_read on public.dragon_friends for select to authenticated using(auth.uid() in (sender,recipient));
create policy dragon_directory_read on public.profiles for select to authenticated using(true);
create policy dragon_ranking_read on public.ratings for select to authenticated using(true);
revoke insert,update,delete,truncate on public.profiles,public.user_roles,public.ratings,public.games,public.game_moves,public.game_invites,public.ai_consents,public.dragon_friends,public.dragon_admin_log,public.dragon_settings from anon,authenticated;
grant select on public.dragon_settings to anon,authenticated;
grant select on public.dragon_friends to authenticated;
grant all on public.dragon_friends,public.dragon_admin_log,public.dragon_settings to service_role;

create function public.dragon_apply(p_game uuid,p_actor uuid,p_revision int,p_action text,p_ply int default null,p_uci text default null,p_fen text default null,p_result text default null,p_reason text default null)
returns public.games language plpgsql security invoker set search_path='' as $$
declare g public.games; t timestamptz; spent int; white_turn boolean; we int; be int; chance numeric; delta int;
begin
 select * into strict g from public.games where id=p_game for update;
 if p_actor not in (g.white_id,g.black_id) or g.revision<>p_revision or g.status<>'active' then
   raise exception 'Trận đấu đã thay đổi. Hãy thử lại.';
 end if;
 if exists(select 1 from public.profiles where id=p_actor and locked) then raise exception 'Tài khoản đã bị khóa.'; end if;
 t:=clock_timestamp();
 white_turn:=mod((select count(*) from public.game_moves where game_id=g.id),2)=0;
 spent:=least(2147483647,greatest(0,extract(epoch from t-g.turn_at)*1000))::int;
 if (white_turn and spent>=g.white_ms) or (not white_turn and spent>=g.black_ms) then
   g.result:=case when white_turn then '0-1' else '1-0' end;
   g.reason:='timeout';
 elsif p_action='timeout' then
   return g;
 elsif p_action='move' then
   if p_actor<>(case when white_turn then g.white_id else g.black_id end) then raise exception 'Chưa tới lượt.'; end if;
   insert into public.game_moves(game_id,ply,player_id,uci) values(g.id,p_ply,p_actor,p_uci);
   g.fen:=p_fen;
   g.result:=p_result;
   g.reason:=p_reason;
   g.draw_by:=null;
 elsif p_action='offer' then
   if g.draw_by is not null then raise exception 'Đã có đề nghị hòa.'; end if;
   g.draw_by:=p_actor;
 elsif p_action='accept_draw' then
   if g.draw_by is null or g.draw_by=p_actor then raise exception 'Không có lời mời hòa từ đối thủ.'; end if;
   g.result:='1/2-1/2';
   g.reason:='agreement';
 elsif p_action='resign' then
   g.result:=case when p_actor=g.white_id then '0-1' else '1-0' end;
   g.reason:='resigned';
 else raise exception 'Thao tác không hợp lệ.';
 end if;
 if p_action='move' or g.result is not null then
   if white_turn then g.white_ms:=greatest(0,g.white_ms-spent); else g.black_ms:=greatest(0,g.black_ms-spent); end if;
   g.turn_at:=t;
 end if;
 if g.result is not null then
   g.status:='finished';
   if g.mode='classic' then
     insert into public.ratings(user_id) select id from unnest(array[g.white_id,g.black_id]) id order by id on conflict do nothing;
     perform user_id from public.ratings where user_id in(g.white_id,g.black_id) order by user_id for update;
     select elo into we from public.ratings where user_id=g.white_id;
     select elo into be from public.ratings where user_id=g.black_id;
     chance:=1/(1+power(10::numeric,(be-we)/400::numeric));
     delta:=round(24*((case g.result when '1-0' then 1 when '0-1' then 0 else 0.5 end)-chance));
     update public.ratings set elo=greatest(0,elo+case when user_id=g.white_id then delta else -delta end),games_played=games_played+1 where user_id in(g.white_id,g.black_id);
   end if;
 end if;
 update public.games set white_ms=g.white_ms,black_ms=g.black_ms,turn_at=g.turn_at,draw_by=g.draw_by,fen=g.fen,result=g.result,reason=g.reason,status=g.status,revision=revision+1 where id=g.id returning * into g;
 return g;
end $$;

create function public.dragon_join(p_code uuid,p_actor uuid,p_confirm boolean)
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
 if i.mode<>'classic' and p_confirm is distinct from true then raise exception 'Cần đồng ý chế độ AI trước khi vào phòng.'; end if;
 if i.mode='owner_ai' and not exists(select 1 from public.user_roles where user_id=i.sender_id and role='owner') then raise exception 'Phòng Owner AI không còn khả dụng.'; end if;
 if exists(select 1 from public.profiles where locked and id in(i.sender_id,p_actor)) then raise exception 'Tài khoản đã bị khóa.'; end if;
 insert into public.games(white_id,black_id,mode,minutes,white_ms,black_ms)
 values(case when i.white_host then i.sender_id else p_actor end,case when i.white_host then p_actor else i.sender_id end,i.mode,i.minutes,i.minutes*60000,i.minutes*60000) returning * into g;
 if i.mode<>'classic' then insert into public.ai_consents(game_id,user_id) values(g.id,i.sender_id),(g.id,p_actor); end if;
 update public.game_invites set recipient_id=p_actor,status='accepted',game_id=g.id where id=i.id;
 return g;
end $$;
revoke all on function public.dragon_join(uuid,uuid,boolean),public.dragon_apply(uuid,uuid,int,text,int,text,text,text,text) from public,anon,authenticated;
grant execute on function public.dragon_join(uuid,uuid,boolean),public.dragon_apply(uuid,uuid,int,text,int,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
