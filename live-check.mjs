import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {url,key} from './config.js';
const records=JSON.parse(process.env.DRAGON_TEST_USERS);
const clients=[];
const traces=[];
for(const {email,password} of records){
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.signInWithPassword({email,password});
 assert.ifError(error);
 const {session,user}=data;
 const api=async(action,data={})=>{
   const res=await fetch(url+'/functions/v1/dragon-match',{method:'POST',headers:{apikey:key,authorization:'Bearer '+session.access_token,'content-type':'application/json'},body:JSON.stringify({action,...data})});
   const payload=await res.json();
   traces.push([action,res.status]);
   return {status:res.status,payload};
 };
 clients.push({client,api,id:user.id});
}
const [owner,guest,outsider]=clients;
async function ok(actor,action,data){
 const res=await actor.api(action,data);
 assert.equal(res.status,200,action+' '+JSON.stringify(res.payload));
 return res.payload;
}
let channel;
let connectedGuest;
try{
 assert.equal((await ok(owner,'me')).role,'owner');
 assert.equal((await ok(guest,'me')).role,'player');
 await ok(outsider,'me');
 assert.equal((await guest.api('admin_overview')).status,403);
 assert.equal((await guest.api('room',{mode:'owner_ai',minutes:5,confirm:true})).status,403);
 const roleWrite=await guest.client.from('user_roles').insert({user_id:guest.id,role:'owner'});
 assert.ok(roleWrite.error,'RLS must block role writes');
 const room=await ok(owner,'room',{mode:'classic',minutes:5,color:'w'});
 const game=await ok(guest,'join',{code:room.id});
 const hidden=await outsider.client.from('games').select('id').eq('id',game.id);
 assert.ifError(hidden.error);assert.equal(hidden.data.length,0);
 assert.equal((await outsider.api('move',{game:game.id,revision:0,uci:'e2e4'})).status,403);
 assert.ok((await guest.client.from('game_moves').insert({game_id:game.id,ply:1,player_id:guest.id,uci:'e7e5'})).error);
 const observed=[];
 channel=guest.client.channel('dragon-integration-'+game.id).on('postgres_changes',{event:'UPDATE',schema:'public',table:'games',filter:'id=eq.'+game.id},e=>observed.push(e.new.revision));
 await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Realtime subscribe timeout')),12000);
   channel.subscribe(status=>{if(status==='SUBSCRIBED'){clearTimeout(timer);resolve();}});
 });
 assert.equal((await guest.api('move',{game:game.id,revision:0,uci:'e7e5'})).status,409);
 assert.equal((await owner.api('move',{game:game.id,revision:0,uci:'e2e5'})).status,422);
 let latest=await ok(owner,'move',{game:game.id,revision:0,uci:'f2f3'});
 for(let i=0;i<32&&!observed.includes(1);i++)await new Promise(resolve=>setTimeout(resolve,250));
 assert.ok(observed.includes(1),'Opponent should receive revision 1 through Realtime');
 await guest.client.removeChannel(channel);channel=null;
 latest=await ok(guest,'move',{game:game.id,revision:latest.revision,uci:'e7e5'});
 latest=await ok(owner,'move',{game:game.id,revision:latest.revision,uci:'g2g4'});
 connectedGuest=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const signed=await connectedGuest.auth.signInWithPassword(records[1]);assert.ifError(signed.error);
 const restored=await connectedGuest.from('game_moves').select('uci').eq('game_id',game.id).order('ply');
 assert.ifError(restored.error);assert.deepEqual(restored.data.map(r=>r.uci),['f2f3','e7e5','g2g4']);
 latest=await ok(guest,'move',{game:game.id,revision:latest.revision,uci:'d8h4'});
 assert.equal(latest.result,'0-1');assert.equal(latest.reason,'checkmate');
 let rank=await owner.client.from('ratings').select('elo,games_played').eq('user_id',owner.id).single();
 assert.ifError(rank.error);assert.equal(rank.data.games_played,1);assert.equal(rank.data.elo,1188);
 const ai=await ok(owner,'room',{mode:'owner_ai',minutes:3,color:'b',confirm:true});
 assert.notEqual((await guest.api('join',{code:ai.id,confirm:false})).status,200);
 const aiGame=await ok(guest,'join',{code:ai.id,confirm:true});
 const consent=await guest.client.from('ai_consents').select('user_id').eq('game_id',aiGame.id);
 assert.ifError(consent.error);assert.equal(consent.data.length,2);
 const res=await ok(guest,'resign',{game:aiGame.id,revision:0});
 assert.equal(res.result,'0-1');
 rank=await owner.client.from('ratings').select('elo,games_played').eq('user_id',owner.id).single();
 assert.ifError(rank.error);assert.equal(rank.data.games_played,1);
 const full=await ok(owner,'room',{mode:'full_ai',minutes:3,recipient:guest.id,confirm:true});
 assert.notEqual((await outsider.api('join',{code:full.id,confirm:true})).status,200);
 await ok(guest,'decline',{code:full.id});
 const admin=await ok(owner,'admin_overview');
 assert.ok(admin.online>=3);
 await ok(owner,'admin_lock',{target:outsider.id,locked:true});
 assert.equal((await outsider.api('me')).status,403);
 await ok(owner,'admin_lock',{target:outsider.id,locked:false});
 await ok(owner,'friend',{target:guest.id});
 await ok(guest,'accept_friend',{target:owner.id});
 const friends=await guest.client.from('dragon_friends').select('accepted');
 assert.ifError(friends.error);assert.deepEqual(friends.data,[{accepted:true}]);
 console.log('PASS Live Auth, Owner/Player, isolation, Realtime, reconnect, checkmate, Elo, AI consent, invite decline, moderation, friendship');
} finally {
 console.log(JSON.stringify(traces));
 if(channel)await guest.client.removeChannel(channel);
 for(const {client} of clients)await client.removeAllChannels();
}
