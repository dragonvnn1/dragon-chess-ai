import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { Chess } from 'npm:chess.js@1.4.0';
const url = Deno.env.get('SUPABASE_URL')!;
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, secret, {auth:{persistSession:false,autoRefreshToken:false}});
const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
function send(data: unknown, status=200) {
  return Response.json(data,{status,headers:cors});
}
function value<T>(r:{data:T,error:{message:string}|null}):T {
  if(r.error) throw Error(r.error.message);
  return r.data;
}
const uuid = (s:unknown):s is string => typeof s==='string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(s);
Deno.serve(async req=>{
  if(req.method==='OPTIONS') return new Response(null,{headers:cors});
  if(req.method!=='POST') return send({error:'Phương thức không hợp lệ.'},405);
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token) return send({error:'Hãy đăng nhập.'},401);
  const {data:{user},error}=await db.auth.getUser(token);
  if(error || !user) return send({error:'Phiên đăng nhập đã hết hạn.'},401);
  const id=user.id;
  try {
    const body=await req.json();
    const {action}=body;
    const profile=value(await db.from('profiles').select('*').eq('id',id).maybeSingle());
    if(profile?.locked) return send({error:'Tài khoản đã bị khóa.'},403);
    const role=value(await db.from('user_roles').select('role').eq('user_id',id).maybeSingle())?.role ?? 'player';
    if(!profile) {
      const name=String(user.user_metadata?.display_name ?? '').trim().slice(0,40) || 'Kỳ thủ ' + id.slice(0,6);
      value(await db.from('profiles').upsert({id,display_name:name},{onConflict:'id',ignoreDuplicates:true}));
    }
    if(action==='me'){
      value(await db.from('ratings').upsert({user_id:id},{onConflict:'user_id',ignoreDuplicates:true}));
      value(await db.from('profiles').update({last_seen:new Date().toISOString()}).eq('id',id));
      return send({role});
    }
    if(action==='profile'){
      const name=String(body.name ?? '').trim();
      const avatar=String(body.avatar ?? '').trim();
      if(!name || name.length>40 || avatar.length>500 || (avatar && !/^https:\/\//i.test(avatar))) throw Error('Tên tối đa 40 ký tự. Avatar dùng URL HTTPS.');
      value(await db.from('profiles').update({display_name:name,avatar_url:avatar || null}).eq('id',id));
      return send({ok:true});
    }
    if(action==='room'){
      const {mode,minutes,recipient=null}=body;
      if(!['classic','friendly','owner_ai','full_ai'].includes(mode) || ![1,3,5,10,15,30].includes(minutes) || (recipient!==null && (!uuid(recipient)||recipient===id))) throw Error('Thông tin phòng không hợp lệ.');
      if(['owner_ai','full_ai'].includes(mode) && role!=='owner') return send({error:'Chỉ Owner được mở chế độ này.'},403);
      if(['owner_ai','full_ai'].includes(mode) && body.confirm!==true) throw Error('Cần đồng ý chế độ AI trước khi tạo phòng.');
      return send(value(await db.from('game_invites').insert({sender_id:id,recipient_id:recipient,mode,minutes,white_host:body.color!=='b'}).select().single()));
    }
    if(['room_info','join','decline'].includes(action)){
      if(!uuid(body.code)) throw Error('Mã phòng không hợp lệ.');
      if(action==='join') return send(value(await db.rpc('dragon_join',{p_code:body.code,p_actor:id,p_confirm:body.confirm===true})));
      if(action==='decline'){
        return send(value(await db.from('game_invites').update({status:'declined'}).eq('id',body.code).eq('recipient_id',id).eq('status','pending').select('id').single()));
      }
      const room=value(await db.from('game_invites').select('sender_id,recipient_id,mode,minutes,status,created_at').eq('id',body.code).maybeSingle());
      if(!room || (room.recipient_id && ![room.recipient_id,room.sender_id].includes(id)) || room.status==='declined') return send({error:'Phòng không khả dụng.'},404);
      return send({mode:room.mode,minutes:room.minutes,status:room.status});
    }
    if(['friend','accept_friend','remove_friend'].includes(action)){
      if(!uuid(body.target)||body.target===id) throw Error('Người chơi không hợp lệ.');
      if(action==='friend') value(await db.from('dragon_friends').insert({sender:id,recipient:body.target}));
      if(action==='accept_friend') value(await db.from('dragon_friends').update({accepted:true}).eq('sender',body.target).eq('recipient',id));
      if(action==='remove_friend') value(await db.from('dragon_friends').delete().or('and(sender.eq.'+id+',recipient.eq.'+body.target+'),and(sender.eq.'+body.target+',recipient.eq.'+id+')'));
      return send({ok:true});
    }
    if(typeof action==='string' && action.startsWith('admin_')){
      if(role!=='owner') return send({error:'Cần quyền Owner.'},403);
      if(action==='admin_overview'){
        const [players,games,logs,online,gameCount,playerCount]=await Promise.all([
          db.from('profiles').select('id,display_name,locked').order('display_name').limit(100),
          db.from('games').select('*').order('created_at',{ascending:false}).limit(50),
          db.from('dragon_admin_log').select('*').order('created_at',{ascending:false}).limit(30),
          db.from('profiles').select('id',{count:'exact',head:true}).gte('last_seen',new Date(Date.now()-180000).toISOString()).eq('locked',false),
          db.from('games').select('id',{count:'exact',head:true}),
          db.from('profiles').select('id',{count:'exact',head:true})
        ]);
        return send({players:value(players),games:value(games),logs:value(logs),online:online.count,gamesCount:gameCount.count,playersCount:playerCount.count});
      }
      if(action==='admin_void_match'){
        if(!uuid(body.game)) throw Error('Mã trận không hợp lệ.');
        return send(value(await db.rpc('dragon_void_match',{p_game:body.game,p_actor:id,p_reason:body.reason})));
      }
      if(action==='admin_lock'){
        if(!uuid(body.target)||body.target===id||typeof body.locked!=='boolean') throw Error('Người chơi không hợp lệ.');
        const targetRole=value(await db.from('user_roles').select('role').eq('user_id',body.target).maybeSingle());
        if(targetRole?.role==='owner') throw Error('Không thể khóa Owner.');
        value(await db.from('profiles').update({locked:body.locked}).eq('id',body.target).select('id').single());
      } else if(action==='admin_role'){
        if(!uuid(body.target)||body.target===id||!['owner','player'].includes(body.role)) throw Error('Thay đổi quyền không hợp lệ.');
        value(await db.from('user_roles').upsert({user_id:body.target,role:body.role}));
      } else if(action==='admin_settings'){
        if(typeof body.announcement!=='string'||body.announcement.length>300) throw Error('Thông báo tối đa 300 ký tự.');
        value(await db.from('dragon_settings').update({announcement:body.announcement}).eq('id',true));
      } else throw Error('Thao tác không hợp lệ.');
      value(await db.from('dragon_admin_log').insert({actor:id,action,details:{target:body.target,locked:body.locked,role:body.role,announcement:body.announcement}}));
      return send({ok:true});
    }
    if(!['move','offer','accept_draw','resign','timeout'].includes(action) || !uuid(body.game)) throw Error('Thao tác không hợp lệ.');
    const game=value(await db.from('games').select('*').eq('id',body.game).maybeSingle());
    if(!game || ![game.white_id,game.black_id].includes(id)) return send({error:'Không có quyền vào trận.'},403);
    if(game.status!=='active' || body.revision!==game.revision) return send({error:'Trận đấu đã thay đổi. Hãy thử lại.'},409);
    const args:Record<string,unknown>={p_game:game.id,p_actor:id,p_revision:game.revision,p_action:action};
    if(action==='move'){
      if(typeof body.uci!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(body.uci)) throw Error('Nước đi không hợp lệ.');
      const chess=new Chess();
      const moves=value(await db.from('game_moves').select('uci,ply').eq('game_id',game.id).order('ply').limit(1000));
      if(moves.length>=1000) throw Error('Ván vượt quá giới hạn lưu trữ.');
      const move=(uci:string)=>chess.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
      for(const row of moves) move(row.uci);
      if((chess.turn()==='w'?game.white_id:game.black_id)!==id) return send({error:'Chưa tới lượt.'},409);
      try {move(body.uci);} catch {return send({error:'Nước đi không hợp lệ.'},422);}
      args.p_ply=moves.length+1;
      args.p_uci=body.uci;
      args.p_fen=chess.fen();
      if(chess.isCheckmate()){
        args.p_result=chess.turn()==='w'?'0-1':'1-0'; args.p_reason='checkmate';
      } else if(chess.isDraw()){
        args.p_result='1/2-1/2'; args.p_reason='draw';
      }
    }
    return send(value(await db.rpc('dragon_apply',args)));
  } catch(e) {
    console.warn(e instanceof Error? e.message : String(e));
    const message=e instanceof Error?e.message:'Thao tác thất bại.';
    return send({error:/[À-ỹ]/.test(message)?message:'Thao tác thất bại hoặc dữ liệu đã thay đổi.'},400);
  }
});
