-- Run as an administrator on dragon-chess-ai. All test data is rolled back.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  player_id uuid := gen_random_uuid();
  game public.games;
  saved_id uuid;
begin
  insert into auth.users(id) values(owner_id),(player_id);
  insert into public.profiles(id,display_name) values(owner_id,'QA Owner'),(player_id,'QA Player');
  insert into public.user_roles values(owner_id,'owner');
  insert into public.ratings(user_id) values(owner_id),(player_id);
  insert into public.games(white_id,black_id,mode) values(owner_id,player_id,'classic') returning * into game;
  saved_id:=game.id;
  if has_function_privilege('authenticated','public.dragon_void_match(uuid,uuid,text)','EXECUTE') then
    raise exception 'Authenticated must not execute admin RPC directly';
  end if;
  begin
    perform public.dragon_void_match(saved_id,player_id,'QA');
    raise exception 'Player cancellation unexpectedly succeeded' using errcode='XX000';
  exception when raise_exception then null;
  end;
  select * into game from public.dragon_void_match(saved_id,owner_id,'QA');
  if game.status<>'finished' or game.reason<>'voided' or game.result is not null or game.revision<>1 then
    raise exception 'Incorrect void result';
  end if;
  if (select count(*) from public.dragon_admin_log where actor=owner_id and details->>'game_id'=saved_id::text)<>1 then
    raise exception 'Missing audit entry';
  end if;
  if exists(select 1 from public.ratings where user_id in(owner_id,player_id) and (elo<>1200 or games_played<>0)) then
    raise exception 'Void must preserve Elo';
  end if;
  begin
    perform public.dragon_void_match(saved_id,owner_id,'QA retry');
    raise exception 'Repeated cancellation unexpectedly succeeded' using errcode='XX000';
  exception when raise_exception then null;
  end;

  insert into public.games(white_id,black_id,mode) values(owner_id,player_id,'classic') returning * into game;
  select * into game from public.dragon_apply(game.id,owner_id,0,'offer');
  select * into game from public.dragon_apply(game.id,player_id,1,'accept_draw');
  if game.status<>'finished' or game.result<>'1/2-1/2' or game.reason<>'agreement' then
    raise exception 'Draw handshake failed';
  end if;

  insert into public.games(white_id,black_id,mode,white_ms,turn_at) values(owner_id,player_id,'classic',1000,clock_timestamp()-interval '2 seconds') returning * into game;
  select * into game from public.dragon_apply(game.id,player_id,0,'timeout');
  if game.status<>'finished' or game.result<>'0-1' or game.reason<>'timeout' or game.white_ms<>0 then
    raise exception 'Timeout settlement failed';
  end if;
end;
$test$;
select 'PASS owner cancellation, player and direct grants, preserved Elo, audit, draw, timeout' as result;
rollback;
