import './style.css';
import {describeResult} from './game-result.js';
import {Chess} from 'chess.js';
import {createClient} from '@supabase/supabase-js';
import {url,key} from './config.js';

const db=createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true}});
const $=id=>document.getElementById(id);
const modes={classic:'Classic',friendly:'Giao hữu',owner_ai:'Owner AI',full_ai:'Full AI'};
const publicModeHelp={classic:'Đấu với bạn bè và tính Elo.',blitz:'Đấu Classic nhanh, 3 phút mỗi bên, có tính Elo.',friendly:'Đấu với bạn bè, không tính Elo.',owner_ai:'Có AI chỉ nước dành cho chủ phòng, không tính Elo.',full_ai:'Chế độ AI dành cho Owner, không tính Elo.'};
const isAiMode=mode=>mode==='owner_ai'||mode==='full_ai';
const reasons={checkmate:'Chiếu hết',draw:'Hòa cờ',agreement:'Đồng ý hòa',timeout:'Hết giờ',resigned:'Đầu hàng',voided:'Trận đã bị hủy'};
const figures={k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'};
const files='abcdefgh';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let chess=new Chess(), session, role='player', profile, minutes=10, localMode='online', orientation='w';
let selected=null, match=null, page='play', pendingRoom=null, channel, refreshId=0, busy=false, clockBusy=false;
let gameLoad, moveInFlight, boardMarkup='', realtimeReady=false;
let coaching=false, coachedFen='', editingRoom=false;
let liveResultKey=null, replay=null, effectTimer;
let names={}, ratings={}, roomCode=new URLSearchParams(location.search).get('room');
let soundOn=localStorage.getItem('sound')!=='off', audio, lastNotice, engine, engineRequest=0, arrow='';
const gameId=()=>match?.id;
const userId=()=>session?.user.id;
const mine=()=>match?.black_id===userId()?'b':'w';
const stockfishMinElo=1320;
const practiceSettings={
  'bot-elo':{min:1,max:3190,initial:stockfishMinElo},
  'practice-elo':{min:1,max:3500,initial:1200}
};
function practiceKey(id){return 'dragon-training-'+(userId()??'guest')+'-'+id;}
function validPracticeElo(raw,id){
  const {min,max,initial}=practiceSettings[id];
  if(raw===null||raw==='')return initial;
  const n=Number(raw);
  return Number.isFinite(n)?Math.max(min,Math.min(max,Math.round(n))):initial;
}
function practiceElo(id){return validPracticeElo(localStorage.getItem(practiceKey(id)),id);}
const resetRedirect=()=>location.origin+location.pathname+'?recover=1';
const startRedirect=()=>location.origin+location.pathname;
const safeAvatar=s=>typeof s==='string'&&/^https:\/\//i.test(s)?s:'';
function note(message){
  $('notification').textContent=message;
  $('notification').hidden=false;
  clearTimeout(lastNotice);
  lastNotice=setTimeout(()=>$('notification').hidden=true,4800);
}
function error(err){
  if(err?.code==='over_email_send_rate_limit'){
    note('Dịch vụ email đang giới hạn lượt gửi. Nếu tài khoản đã được xác nhận, hãy chọn Đăng nhập.');
    return;
  }
  if(err?.code==='email_address_not_authorized'){
    note('Dịch vụ email hiện chưa gửi được tới địa chỉ này. Hãy liên hệ quản trị viên.');
    return;
  }
  if(err?.code==='email_not_confirmed'){
    note('Tài khoản chưa xác nhận. Kiểm tra hộp thư đến và thư rác.');
    return;
  }
  if(err?.code==='invalid_credentials'){
    note('Email hoặc mật khẩu chưa đúng.');
    return;
  }
  note(err?.name==='TimeoutError'?'Máy chủ phản hồi chậm. Bàn cờ đang đồng bộ lại.':err?.message || String(err));
}
function result(res){if(res.error)throw res.error;return res.data;}
async function api(action,data={}){
  if(!session) throw Error('Hãy đăng nhập để tiếp tục.');
  const response=await fetch(url+'/functions/v1/dragon-match',{method:'POST',headers:{apikey:key,authorization:'Bearer '+session.access_token,'content-type':'application/json'},body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(15000)});
  const payload=await response.json();
  if(!response.ok) throw Error(payload.error||payload.message||'Mất kết nối với máy chủ.');
  return payload;
}
function moveUci(board,uci){
  return board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
}
function bind(id,fn,event='click'){
  $(id).addEventListener(event,e=>{try{Promise.resolve(fn(e)).catch(error);}catch(err){error(err);}});
}
function dialog(html,header){
  $('dialog-content').innerHTML='<h2>'+esc(header)+'</h2>'+html+'<div class="wrap"><button id="close-dialog">Đóng</button></div>';
  if(!$('dialog').open)$('dialog').showModal();
  bind('close-dialog',()=>$('dialog').close());
}
function tone(move){
  soundSequence(chess.inCheck()?[710,540]:move?.captured?[300,210]:[440]);
}
function soundSequence(seq){
  if(!soundOn||!audio||audio.state!=='running')return;
  seq.forEach((freq,i)=>{
    const osc=audio.createOscillator(), gain=audio.createGain(), start=audio.currentTime+i*.09;
    osc.frequency.value=freq;gain.gain.setValueAtTime(.11,start);gain.gain.exponentialRampToValueAtTime(.001,start+.11);
    osc.connect(gain).connect(audio.destination);osc.start(start);osc.stop(start+.11);
  });
}
document.addEventListener('pointerdown',()=>{if(!audio&&window.AudioContext)audio=new AudioContext();if(audio?.state==='suspended')void audio.resume();});
function squareAt(r,c){return orientation==='w'?files[c]+(8-r):files[7-c]+(r+1);}
function canMove(){
  if(match)return match.status==='active'&&chess.turn()===mine()&&navigator.onLine&&!busy;
  return !chess.isGameOver()&&(localMode==='analysis'||(localMode==='training'&&chess.turn()==='w'));
}
function showBoard(animate=false){
  const position=replay?.board??chess;
  const last=position.history({verbose:true}).at(-1);
  const targets=new Map((selected?chess.moves({square:selected,verbose:true}):[]).map(move=>[move.to,move]));
  const capturedSquare=last?.captured
    ? last.isEnPassant()?last.to[0]+last.from[1]:last.to
    : null;
  const focus=document.activeElement?.dataset.square;
  const checked=position.inCheck()?position.findPiece({type:'k',color:position.turn()})[0]:null;
  const markup=Array.from({length:64},(_,i)=>{
    const r=i>>3,c=i%8,sq=squareAt(r,c),p=position.get(sq);
    const choice=targets.get(sq);
    const cls=['square',(r+c)%2?'dark':'',selected===sq?'selected':'',choice?'legal':'',choice?.captured?'capture-target':'',last&&[last.from,last.to].includes(sq)?'last':'',capturedSquare===sq?'last-capture':'',checked===sq?'in-check':''].join(' ');
    const captureLabel=choice?.captured?' · Có thể ăn quân':capturedSquare===sq?' · Quân vừa bị ăn':'';
    return '<button class="'+cls+'" data-square="'+sq+'" aria-label="'+sq+(p?' '+(p.color==='w'?'trắng':'đen')+' '+figures[p.type]:'')+captureLabel+(checked===sq?' · Vua đang bị chiếu':'')+'">'+(p?'<span class="piece '+(p.color==='w'?'white':'')+'">'+figures[p.type]+'</span>':'')+(c===0?'<span class="coord">'+sq[1]+'</span>':'')+(r===7?'<span class="coord file">'+sq[0]+'</span>':'')+'</button>';
  }).join('');
  if(markup===boardMarkup)return;
  boardMarkup=markup;
  $('board').innerHTML=markup;
  if(focus)$('board').querySelector('[data-square="'+focus+'"]')?.focus({preventScroll:true});
  if(last&&animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const coords=s=>[...$('board').children].findIndex(b=>b.dataset.square===s);
    const from=coords(last.from),to=coords(last.to);
    const size=$('board').children[to].getBoundingClientRect().width;
    const x=(from%8-to%8)*size,y=((from>>3)-(to>>3))*size;
    $('board').children[to].querySelector('.piece')?.animate([{transform:'translate('+x+'px,'+y+'px)'},{transform:'translate(0,0)'}],{duration:145,easing:'ease-out'});
  }
  renderArrow();
}
function renderArrow(){
  $('arrows').replaceChildren();
  if(replay||!/^[a-h][1-8][a-h][1-8]/.test(arrow))return;
  const at=s=>{const f=files.indexOf(s[0]),r=Number(s[1]);return orientation==='w'?[f+.5,8.5-r]:[7.5-f,r-.5];};
  const [x,y]=at(arrow.slice(0,2)),[x2,y2]=at(arrow.slice(2,4));
  const angle=Math.atan2(y2-y,x2-x);
  const markup='<path d="M'+x+' '+y+' L'+(x2-.3*Math.cos(angle))+' '+(y2-.3*Math.sin(angle))+' M'+(x2+.04*Math.cos(angle))+' '+(y2+.04*Math.sin(angle))+' l'+(.46*Math.cos(angle+2.55))+' '+(.46*Math.sin(angle+2.55))+' M'+x2+' '+y2+' l'+(.46*Math.cos(angle-2.55))+' '+(.46*Math.sin(angle-2.55))+'" fill="none" stroke="#ffd04f" stroke-width=".18" stroke-linecap="round" opacity=".9"/>';
  $('arrows').innerHTML=markup;
}
function showCaptures(){
  const used=(replay?.board??chess).history({verbose:true});
  for(const [id,color] of [['player-captures',orientation],['opponent-captures',orientation==='w'?'b':'w']]){
    const captures=used.filter(move=>move.color===color&&move.captured).map(move=>move.captured);
    const row=$(id);
    row.hidden=!captures.length;
    row.innerHTML=captures.length?'<span>Đã ăn '+captures.length+' quân</span><span aria-hidden="true" class="capture-pieces '+(color==='b'?'light-pieces':'')+'">'+captures.map(piece=>figures[piece]).join(' ')+'</span>':'';
  }
}
function showMoves(){
  const moves=chess.history();
  $('export').disabled=!moves.length;
  $('moves').innerHTML=moves.length?moves.filter((_,i)=>i%2===0).map((m,i)=>'<div class="move-row"><span>'+(i+1)+'.</span><b>'+esc(m)+'</b><b>'+esc(moves[2*i+1]||'')+'</b></div>').join(''):'<p>Chưa có nước đi.</p>';
  $('moves').scrollTop=$('moves').scrollHeight;
}
function ownsAssist(game){return role==='owner'&&game.aiHost===userId();}
function gameModeLabel(mode,minutes){return mode==='owner_ai'?'Phòng riêng':mode==='classic'&&minutes===3?'Cờ chớp':modes[mode];}
function modeActive(){return role==='owner'&&(!match?localMode!=='online':match.mode==='owner_ai'?ownsAssist(match):match.status==='finished'||match.mode==='full_ai');}
function render(animate=false){
  const waiting=localMode==='online'&&!match&&!!pendingRoom;
  $('waiting').hidden=!waiting;
  $('board-area').hidden=waiting;
  $('room-setup').hidden=waiting&&!editingRoom;
  $('play-title').textContent=match?'Trận đấu':waiting?'Phòng riêng':'Chơi cờ';
  const modeSelect=$('mode');
  for(const mode of ['full_ai','owner_ai']){
    const option=modeSelect.querySelector('[value='+mode+']');
    if(role==='owner'&&!option)modeSelect.add(new Option(modes[mode],mode));
    else if(role!=='owner'&&option)option.remove();
  }
  const choice=modeSelect.value;
  $('mode-explanation').textContent=publicModeHelp[choice];

  $('room-controls').hidden=localMode!=='online'||!!match;
  $('game-controls').hidden=!match;
  const outcome=gameOutcome();
  renderResult(outcome);
  renderReplay();
  $('engine-controls').hidden=!modeActive()||!!replay;
  $('training-ratings').hidden=localMode!=='training';
  if(localMode==='training'){
    for(const id of Object.keys(practiceSettings)){
      if(document.activeElement!==$(id))$(id).value=String(practiceElo(id));
    }
  }
  $('hint').disabled=busy;
  $('restart').hidden=!!match||localMode==='online';
  $('review').hidden=!(match?.status==='finished'||localMode==='analysis')||!chess.history().length;
  $('admin-tab').hidden=role!=='owner';
  $('account').textContent=session?(profile?.display_name||'Tài khoản'):'Đăng nhập';
  for(const [id,mode] of [['online-mode','online'],['train-mode','training'],['analysis-mode','analysis']])$(id).classList.toggle('chosen',mode===localMode);
  const side=orientation, other=side==='w'?'b':'w';
  function label(c){
    const color=c==='w'?'Trắng':'Đen',id=c==='w'?match?.white_id:match?.black_id;
    if(localMode==='training'){
      const elo=practiceElo(c==='w'?'practice-elo':'bot-elo');
      if(c==='w')return [profile?.display_name||'Bạn',color+' · Elo luyện tập '+elo];
      const novice=elo<stockfishMinElo;
      return [novice?'Bot tập sự':'Bot Stockfish',color+(novice?' · Mức mô phỏng ':' · Elo mục tiêu ')+elo];
    }
    return [id?(names[id]?.display_name||(id===userId()?'Bạn':'Đối thủ')):'Quân '+color.toLowerCase(),color+(id&&match.mode==='classic'?' · Elo '+(ratings[id]?.elo??1200):'')];
  }
  for(const [who,c] of [['player',side],['opponent',other]]){
    const [name,detail]=label(c);$(who).textContent=name;$(who+'-detail').textContent=detail;
  }
  if(match){
    $('game-state').hidden=!!outcome;
    $('game-state').textContent=outcome?'':(match.mode==='owner_ai'&&ownsAssist(match)?modes.owner_ai:gameModeLabel(match.mode,match.minutes))+' · '+(chess.turn()===mine()?'Đến lượt bạn':'Đến lượt đối thủ')+(chess.inCheck()?' · Chiếu!':'');
    if(match.status==='finished')$('game-actions').innerHTML=(!isAiMode(match.mode)||(match.mode==='owner_ai'?ownsAssist(match):role==='owner')?'<button class="solid" data-game="rematch">Đấu lại</button>':'')+'<button data-game="leave">Về sảnh</button>';
    else $('game-actions').innerHTML=(match.draw_by===userId()?'<span>Đã xin hòa</span>':match.draw_by?'<button data-game="accept_draw">Đồng ý hòa</button>':'<button data-game="offer">Xin hòa</button>')+'<button data-game="resign">Đầu hàng</button><button data-game="leave">Về sảnh</button>';
  }
  $('consent-row').hidden=!isAiMode(choice);
  $('minutes').innerHTML=[1,3,5,10,15,30].map(n=>'<button '+(choice==='blitz'?'disabled ':'')+'data-minutes="'+n+'" class="'+(minutes===n?'chosen':'')+'">'+n+'′</button>').join('');
  $('sound').textContent=soundOn?'Âm thanh bật':'Âm thanh tắt';$('sound').setAttribute('aria-pressed',soundOn);
  showBoard(animate);renderArrow();showMoves();showCaptures();renderTurn(outcome);renderCoach();clocks();
}
function gameOutcome(){
  if(match)return match.status==='finished'?describeResult(match.result,match.reason,mine()):null;
  if(localMode==='online'||!chess.isGameOver())return null;
  const perspective=localMode==='training'?'w':null;
  if(chess.isCheckmate())return describeResult(chess.turn()==='w'?'0-1':'1-0','checkmate',perspective);
  const reason=chess.isStalemate()?'stalemate':chess.isInsufficientMaterial()?'material':chess.isThreefoldRepetition()?'repetition':chess.isDrawByFiftyMoves()?'fifty':'draw';
  return describeResult('1/2-1/2',reason,perspective);
}
function renderResult(outcome){
  const panel=$('result-panel');
  panel.hidden=!outcome;
  const key=match?.id??(localMode==='online'?null:chess);
  if(!outcome){
    if(liveResultKey!==key)finishEffects();
    liveResultKey=key;
    return;
  }
  if(key&&liveResultKey===key){
    liveResultKey=null;
    celebrateOutcome(outcome);
  }
  $('replay-open').hidden=!chess.history().length||!!replay;
  panel.dataset.outcome=outcome.kind;
  for(const [id,value] of [['result-title',outcome.title],['result-score',outcome.score],['result-detail',outcome.detail]]){
    if($(id).textContent!==value)$(id).textContent=value;
    $(id).hidden=!value;
  }
}
function finishEffects(){
  clearTimeout(effectTimer);
  $('result-fx').replaceChildren();
  delete $('result-fx').dataset.effect;
  $('result-panel').classList.remove('result-arrived');
}
function celebrateOutcome(outcome){
  finishEffects();
  const kind=outcome.kind==='neutral'&&outcome.score?'win':outcome.kind;
  const sounds={win:[440,554,659,880],loss:[520,390,293],draw:[440,494,440]};
  if(sounds[kind])soundSequence(sounds[kind]);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const fx=$('result-fx');
  fx.dataset.effect=kind;
  $('result-panel').classList.add('result-arrived');
  if(kind==='win'){
    for(let i=0;i<24;i++){
      const particle=document.createElement('i');
      particle.style.setProperty('--x',(i*37%100)+'%');
      particle.style.setProperty('--delay',(i%9)*35+'ms');
      particle.style.setProperty('--drift',((i%7)-3)*15+'px');
      fx.appendChild(particle);
    }
  }
  effectTimer=setTimeout(finishEffects,2200);
}
function renderReplay(){
  const toolbar=$('replay-toolbar');
  toolbar.hidden=!replay;
  if(!replay)return;
  const {moves,index}=replay;
  const san=index?moves[index-1].san:'Vị trí ban đầu';
  $('replay-position').textContent='Nước '+index+'/'+moves.length+' · '+san;
  for(const name of ['start','prev'])toolbar.querySelector('[data-replay='+name+']').disabled=index===0;
  for(const name of ['next','end'])toolbar.querySelector('[data-replay='+name+']').disabled=index===moves.length;
}
function setReplayIndex(index){
  const board=new Chess();
  for(const move of replay.moves.slice(0,index))board.move({from:move.from,to:move.to,promotion:move.promotion});
  replay.index=index;
  replay.board=board;
  render();
}
bind('replay-open',()=>{
  if(!gameOutcome())return;
  const moves=chess.history({verbose:true});
  if(!moves.length)return;
  replay={moves};
  selected=null;
  setReplayIndex(moves.length);
  $('replay-toolbar').querySelector('[data-replay=prev]').focus();
});
bind('replay-toolbar',event=>{
  if(!replay)return;
  const action=event.target.closest('[data-replay]')?.dataset.replay;
  if(action==='close'){replay=null;render();$('replay-open').focus();return;}
  const {index,moves}=replay;
  const target={start:0,prev:index-1,next:index+1,end:moves.length}[action];
  if(Number.isInteger(target)&&target>=0&&target<=moves.length)setReplayIndex(target);
});
function renderTurn(outcome=gameOutcome()){
  const active=match?.status==='active';
  const myTurn=active&&chess.turn()===mine();
  const label=$('board-turn');
  label.textContent=outcome?outcome.title:moveInFlight?'Đang gửi nước đi…':active
    ? !navigator.onLine?'Mất mạng · Đang chờ kết nối':myTurn?'Đến lượt bạn · '+(mine()==='w'?'Trắng':'Đen'):'Đến lượt đối thủ'
    : match?'Ván đã kết thúc':localMode==='training'?(chess.turn()==='w'?'Đến lượt bạn · Luyện tập':'Bot đang suy nghĩ…'):localMode==='analysis'?'Phân tích thế cờ':'Tạo phòng hoặc nhập mã để đấu';
  label.dataset.turn=outcome?.kind??(myTurn&&!moveInFlight?'you':'other');
  $('board-help').textContent=outcome?outcome.detail:active
    ? 'Chấm vàng là ô đi được. Vòng đỏ là ô ăn quân. Ô viền đỏ cam là nơi quân vừa bị ăn.'
    : match?'Xem lại các nước đi ở mục Nước đi.':'Chọn quân khi đến lượt. Chấm vàng để đi, vòng đỏ để ăn quân.';
}
function left(c){
  if(!match)return minutes*60000;
  const stored=c==='w'?match.white_ms:match.black_ms;
  return match.status==='active'&&(moveInFlight?.turn??chess.turn())===c?Math.max(0,stored-Math.max(0,Date.now()-Date.parse(match.turn_at))):stored;
}
function clocks(){
  for(const [id,c] of [['player-clock',orientation],['opponent-clock',orientation==='w'?'b':'w']]){
    const secs=Math.ceil(left(c)/1000);
    $(id).textContent=Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0');
    $(id).classList.toggle('active',!!match&&match.status==='active'&&chess.turn()===c);
  }
  if(match?.status==='active'&&!moveInFlight&&left(chess.turn())===0&&!clockBusy&&navigator.onLine){
    clockBusy=true;gameCommand('timeout').catch(()=>{}).finally(()=>setTimeout(()=>clockBusy=false,2000));
  }
}
function clearEngine(){
  engineRequest++;arrow='';coachedFen='';$('evaluation').hidden=true;$('coach-step').hidden=true;
}
function selectMode(mode){
  localMode=mode;match=null;moveInFlight=null;busy=false;coaching=false;replay=null;chess=new Chess();selected=null;orientation='w';clearEngine();refreshId++;render();
}
async function gameCommand(action,extra={}){
  if(!match||busy)return;
  const id=match.id;
  try {
    const game=await api(action,{game:id,revision:match.revision,...extra});
    if(gameId()===id && game.revision>match.revision && game.fen===match.fen){
      applySnapshot({...match,...game},chess);
    }
  } finally{
    if(gameId()===id)void loadGame(id).catch(()=>{});
  }
}
async function playMove(from,to,promotion){
  const uci=from+to+(promotion||'');
  selected=null;
  if(match){
    const base=match;
    const turn=chess.turn();
    const move=moveUci(chess,uci);
    const pending={turn,fen:chess.fen()};
    moveInFlight=pending;busy=true;clearEngine();render(true);
    try{
      const game=await api('move',{game:base.id,revision:base.revision,uci});
      if(gameId()!==base.id||moveInFlight!==pending)return;
      moveInFlight=null;busy=false;
      if(game.fen===pending.fen && game.revision===base.revision+1){
        applySnapshot({...base,...game},chess);
        if(game.status==='active')tone(move);
      } else {
        chess.undo();
        render();
        await loadGame(base.id);
      }
    }catch(err){
      if(gameId()===base.id&&moveInFlight===pending){
        moveInFlight=null;busy=false;
        chess.undo();render();
        void loadGame(base.id).catch(()=>{});
        throw err;
      }
    }
    return;
  }
  const move=moveUci(chess,uci);clearEngine();render(true);if(!chess.isGameOver())tone(move);
  if(localMode==='training'&&!chess.isGameOver()){
    const board=chess, request=++engineRequest;
    const best=await trainingReply(board,practiceElo('bot-elo'));
    if(board!==chess||request!==engineRequest||!best)return;
    const reply=moveUci(chess,best);render(true);if(!chess.isGameOver())tone(reply);
  }
}
bind('board',e=>{
  const square=e.target.closest('[data-square]')?.dataset.square;
  if(!square||!canMove())return;
  const possible=selected?chess.moves({square:selected,verbose:true}).filter(m=>m.to===square):[];
  if(possible.length){
    const from=selected;
    if(possible[0].promotion){
      dialog('<div class="wrap">'+[['q','Hậu'],['r','Xe'],['b','Tượng'],['n','Mã']].map(([p,l])=>'<button data-promote="'+p+'">'+l+'</button>').join('')+'</div>','Phong cấp');
      $('dialog-content').querySelectorAll('[data-promote]').forEach(b=>b.onclick=()=>{$('dialog').close();if(canMove())void playMove(from,square,b.dataset.promote).catch(error);});
    }else return playMove(from,square);
  }else{selected=chess.get(square)?.color===chess.turn()&&square!==selected?square:null;showBoard();}
});
async function trainingReply(board,elo){
  if(elo<stockfishMinElo){
    // Very low levels choose legal moves at random. Stronger novice levels use
    // the engine more often as the requested level approaches its native range.
    const engineChance=Math.max(0,(elo-100)/(stockfishMinElo-100));
    if(Math.random()>=engineChance){
      const moves=board.moves({verbose:true});
      const move=moves[Math.floor(Math.random()*moves.length)];
      return move?move.from+move.to+(move.promotion??''):null;
    }
  }
  const result=await analyze(board.fen(),{lines:1,elo:Math.max(stockfishMinElo,elo),moveTime:800});
  return result.best;
}
function analyze(fen,{depth=12,lines=3,skill=20,elo,moveTime}={}){
  if(engine)engine.cancel();
  const worker=new Worker(new URL('engine/stockfish.js',document.baseURI));
  return new Promise((resolve,reject)=>{
    const found=new Map();
    const timer=setTimeout(()=>finish(Error('Stockfish vượt quá thời gian phân tích.')),25000);
    const finish=(err,data)=>{
      clearTimeout(timer);worker.terminate();if(engine?.worker===worker)engine=null;
      if(err)reject(err);else resolve(data);
    };
    engine={worker,cancel:()=>finish(null,{best:null,lines:[]})};
    worker.onerror=()=>finish(Error('Không thể tải Stockfish.'));
    worker.onmessage=e=>{
      const s=String(e.data);
      if(s==='uciok'){
        worker.postMessage('setoption name MultiPV value '+lines);
        worker.postMessage('setoption name Skill Level value '+skill);
        if(elo!==undefined){
          worker.postMessage('setoption name UCI_LimitStrength value true');
          worker.postMessage('setoption name UCI_Elo value '+elo);
        }
        worker.postMessage('position fen '+fen);
        worker.postMessage(moveTime?'go movetime '+moveTime:'go depth '+depth);
      }
      const row=s.match(/multipv (\d+) score (cp|mate) (-?\d+).*?\spv\s(.+)/);
      if(row)found.set(Number(row[1]),{type:row[2],score:Number(row[3]),pv:row[4].split(' ')});
      if(s.startsWith('bestmove '))finish(null,{best:s.split(' ')[1].replace('(none)',''),lines:[...found.entries()].sort((a,b)=>a[0]-b[0]).map(r=>r[1])});
    };
    worker.postMessage('uci');
  });
}
function sanLine(fen,pv){
  const b=new Chess(fen),sequence=[];
  for(const uci of pv.slice(0,8)){try{sequence.push(moveUci(b,uci).san);}catch{break;}}
  return sequence.join(' ');
}
const gameFen=()=>chess.fen();
function coachAllowed(){
  if(role!=='owner'||chess.isGameOver()||replay)return false;
  if(!match)return localMode==='training'||localMode==='analysis';
  return match.status==='active'&&(match.mode==='full_ai'||(match.mode==='owner_ai'&&ownsAssist(match)));
}
function renderCoach(){
  const allowed=coachAllowed(),step=$('coach-step');
  $('coach-controls').hidden=!allowed;
  $('coach').textContent=coaching?'Tắt AI chỉ nước':'AI chỉ nước';
  $('coach').setAttribute('aria-pressed',String(coaching));
  if(!allowed||!coaching){step.hidden=true;return;}
  if(!canMove()){
    step.hidden=false;
    step.textContent=moveInFlight?'Đang xác nhận nước đi…':'AI sẽ chỉ nước khi đến lượt bạn.';
    return;
  }
  const fen=chess.fen();
  if(coachedFen===fen)return;
  coachedFen=fen;
  const request=++engineRequest;
  step.hidden=false;
  step.textContent='Stockfish đang tìm nước đi…';
  analyze(fen,{depth:14,lines:1,skill:20}).then(result=>{
    if(!coaching||request!==engineRequest||!coachAllowed()||!canMove()||chess.fen()!==fen||!result.best)return;
    const move=moveUci(new Chess(fen),result.best);
    const pieces={p:'tốt',n:'mã',b:'tượng',r:'xe',q:'hậu',k:'vua'};
    const instruction='1. Bấm '+pieces[move.piece]+' ở '+move.from+' → 2. Bấm '+move.to;
    step.textContent=instruction+(move.promotion?' → 3. Chọn '+pieces[move.promotion]:'')+' ('+move.san+').';
    arrow=result.best;renderArrow();
  }).catch(()=>{
    if(request!==engineRequest)return;
    coaching=false;coachedFen='';
    $('coach').textContent='AI chỉ nước';
    $('coach').setAttribute('aria-pressed','false');
    step.textContent='Chưa tải được Stockfish. Bấm AI chỉ nước để thử lại.';
  });
}
bind('coach',()=>{
  if(!coachAllowed())return;
  coaching=!coaching;
  if(!coaching){clearEngine();renderArrow();}
  renderCoach();
});
bind('hint',async()=>{
  if(!modeActive()||chess.isGameOver()||(localMode==='training'&&chess.turn()==='b'))return;
  if(coaching){coaching=false;clearEngine();renderCoach();}
  const fen=gameFen(),request=++engineRequest;
  $('evaluation').hidden=false;$('evaluation-text').textContent='Stockfish đang phân tích…';$('lines').replaceChildren();
  const a=await analyze(fen);
  if(request!==engineRequest||!modeActive()||!a.best)return;
  arrow=a.best;renderArrow();
  const first=a.lines[0];
  const signed=first?first.score*(chess.turn()==='w'?1:-1):0;
  $('evaluation-fill').style.width=(first?.type==='mate'?(signed>0?99:1):50+45*Math.tanh(signed/450))+'%';
  $('evaluation-text').textContent=first?.type==='mate'?'Chiếu hết sau '+Math.abs(signed)+' nước':(signed>=0?'+':'')+(signed/100).toFixed(2)+' cho Trắng';
  $('lines').innerHTML=a.lines.map(row=>'<li class="line-item">'+esc(sanLine(fen,row.pv))+'</li>').join('');
});
bind('review',async()=>{
  if(!modeActive()||!(match?.status==='finished'||localMode==='analysis'))return;
  const history=chess.history({verbose:true}).slice(-10), request=++engineRequest;
  $('evaluation').hidden=false;$('lines').replaceChildren();
  const score=line=>line?.type==='mate'?Math.sign(line.score)*10000:line?.score??0;
  const mistakes=[];
  for(const move of history){
    $('evaluation-text').textContent='Đang rà soát '+move.san+'…';
    const before=await analyze(move.before,{depth:8,lines:1});
    if(request!==engineRequest)return;
    const next=new Chess(move.after);
    const after=next.isCheckmate()?{lines:[{type:'cp',score:-10000}]}:next.isDraw()?{lines:[{type:'cp',score:0}]}:await analyze(move.after,{depth:8,lines:1});
    if(request!==engineRequest)return;
    const loss=score(before.lines[0])+score(after.lines[0]);
    if(loss>=140)mistakes.push(move.san+' · mất '+(loss/100).toFixed(1)+' điểm · gợi ý '+sanLine(move.before,before.lines[0]?.pv??[]));
  }
  $('evaluation-text').textContent=mistakes.length?'Sai lầm trong '+history.length+' lượt gần nhất':'Chưa thấy sai lầm lớn trong '+history.length+' lượt gần nhất';
  $('lines').innerHTML=mistakes.map(m=>'<li>'+esc(m)+'</li>').join('');
});
for(const [id,{min,max}] of Object.entries(practiceSettings)){
  bind(id,e=>{
    const value=e.target.valueAsNumber;
    if(!Number.isInteger(value)||value<min||value>max)return;
    localStorage.setItem(practiceKey(id),String(value));
    render();
  },'input');
  bind(id,e=>{
    const input=e.target;
    const value=validPracticeElo(input.value,id);
    localStorage.setItem(practiceKey(id),String(value));
    input.value=String(value);
    render();
  },'change');
}
bind('restart',()=>selectMode(localMode));
bind('flip',()=>{orientation=orientation==='w'?'b':'w';render();});
bind('sound',()=>{soundOn=!soundOn;localStorage.setItem('sound',soundOn?'on':'off');render();});
bind('export',()=>{
  chess.setHeader('Event','Dragon Chess AI');
  chess.setHeader('Result',match?.result??(chess.isCheckmate()?(chess.turn()==='w'?'0-1':'1-0'):chess.isDraw()?'1/2-1/2':'*'));
  if(match){chess.setHeader('White',String(names[match.white_id]?.display_name??'Trắng').replace(/["\\\r\n]/g,''));chess.setHeader('Black',String(names[match.black_id]?.display_name??'Đen').replace(/["\\\r\n]/g,''));}
  const link=document.createElement('a'), href=URL.createObjectURL(new Blob([chess.pgn()],{type:'application/x-chess-pgn'}));
  link.href=href;link.download='dragon-chess.pgn';link.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
});

async function directory(){
  const [players,rank]=await Promise.all([db.from('profiles').select('id,display_name,avatar_url').limit(200),db.from('ratings').select('*').order('elo',{ascending:false}).limit(100)]);
  for(const p of result(players))names[p.id]=p;
  for(const r of result(rank))ratings[r.user_id]=r;
  profile=names[userId()]??profile;
}
function applySnapshot(game,board){
  const previous=gameId()===game.id?match:null;
  const changed=!!previous&&board.fen()!==chess.fen();
  if(!previous){orientation=game.black_id===userId()?'b':'w';coaching=false;replay=null;}
  if(!previous||changed)selected=null;
  if(!previous||changed||previous.status!==game.status)clearEngine();
  chess=board;match=game;localMode='online';
  localStorage.setItem('dragon-game-'+userId(),game.id);
  if(!previous){
    void directory().then(()=>{if(gameId()===game.id)render();}).catch(()=>{});
    showPage('play',false);
  }
  if(changed&&game.status==='active')tone(chess.history({verbose:true}).at(-1));
  render(changed);
}
async function loadGame(id){
  const uid=userId(),epoch=refreshId;
  if(!uid)return;
  if(gameLoad?.id===id && gameLoad.epoch===epoch){
    gameLoad.again=true;
    return gameLoad.promise;
  }
  const load={id,epoch,again:false};
  gameLoad=load;
  load.promise=(async()=>{
    do {
      load.again=false;
      const game=result(await db.from('games')
        .select('*,game_moves(uci,ply),game_invites(sender_id)')
        .eq('id',id).single());
      if(gameLoad!==load||epoch!==refreshId||uid!==userId())return;
      if(game.id===gameId()&&game.revision<=match.revision)continue;
      if(game.mode==='owner_ai')game.aiHost=game.game_invites?.[0]?.sender_id;
      const board=new Chess();
      for(const row of game.game_moves.sort((a,b)=>a.ply-b.ply))moveUci(board,row.uci);
      if(game.fen&&game.fen!==board.fen())throw Error('Chưa đồng bộ được bàn cờ. Hệ thống sẽ thử lại.');
      if(moveInFlight){
        // A draw offer can advance the revision before the pending move commits.
        if(game.status==='active'&&game.fen===match.fen)continue;
        moveInFlight=null;busy=false;
      }
      applySnapshot(game,board);
    } while(load.again);
  })();
  try{return await load.promise;}
  finally{if(gameLoad===load)gameLoad=null;}
}
async function sync(){
  if(!session)return;
  const uid=userId();
  const data=result(await db.from('game_invites').select('*').order('created_at',{ascending:false}).limit(30));
  if(uid!==userId())return;
  const incoming=data.filter(i=>i.recipient_id===uid&&i.status==='pending'&&Date.now()-Date.parse(i.created_at)<86400000);
  $('invites').innerHTML=incoming.map(i=>'<div class="list-row"><span>'+esc(names[i.sender_id]?.display_name??'Lời mời')+' · '+gameModeLabel(i.mode,i.minutes)+' · '+i.minutes+'′</span><div class="wrap"><button data-invite="'+i.id+'">Chấp nhận</button><button data-decline="'+i.id+'">Từ chối</button></div></div>').join('');
  const opened=data.find(i=>i.id===pendingRoom?.id&&i.game_id);
  if(opened){
    await loadGame(opened.game_id);
    if(match?.id===opened.game_id && pendingRoom?.id===opened.id){
      pendingRoom=null;editingRoom=false;$('room-info').hidden=true;$('waiting').hidden=true;localStorage.removeItem('dragon-room-'+uid);
    }
    return;
  }
  if(match)await loadGame(match.id);
}
function realtime(){
  realtimeReady=false;
  if(channel)void db.removeChannel(channel);
  if(!session)return;
  channel=db.channel('dragon-'+userId())
    .on('postgres_changes',{event:'*',schema:'public',table:'games'},e=>{if(match?.id===e.new?.id)void loadGame(match.id).catch(()=>{});})
    .on('postgres_changes',{event:'*',schema:'public',table:'game_invites'},()=>void sync().catch(()=>{}))
    .subscribe(s=>{realtimeReady=s==='SUBSCRIBED';if(realtimeReady)void sync().catch(()=>{});});
}
async function startRoom(recipient=null,offer=null){
  if(!session){authDialog('login');return;}
  const choice=$('mode').value;
  const mode=offer?.mode??(choice==='blitz'?'classic':choice);
  const confirm=!isAiMode(mode)||(offer?window.confirm('Đồng ý dùng '+modes[mode]+' trong trận đấu lại?'):$('consent').checked);
  if(!confirm)throw Error('Hãy xác nhận đồng ý dùng AI.');
  const room=await api('room',{mode,minutes:offer?.minutes??(choice==='blitz'?3:minutes),color:offer?.color??$('color').value,recipient,confirm});
  selectMode('online');showPage('play',false);
  editingRoom=false;pendingRoom=room;localStorage.setItem('dragon-room-'+userId(),room.id);
  displayRoom(room);
}
function displayRoom(room){
  const link=new URL(location.origin+location.pathname);
  link.searchParams.set('room',room.id);
  $('waiting').innerHTML='<h2>Đang chờ đối thủ</h2><p>'+(room.mode==='owner_ai'?modes.owner_ai:gameModeLabel(room.mode,room.minutes))+' · '+room.minutes+' phút mỗi bên</p><label for="invite-url">Link mời</label><input id="invite-url" readonly value="'+esc(link.href)+'"><div class="wrap"><button id="copy-room" class="solid">Sao chép link mời</button><button id="edit-room">Tạo phòng khác</button></div><small>Khi đối thủ vào, bàn cờ sẽ mở và link mời sẽ ẩn.</small>';
  $('room-info').hidden=false;
  $('room-info').textContent='Mã phòng '+room.id;
  bind('copy-room',async()=>{
    const input=$('invite-url');
    try{await navigator.clipboard.writeText(link.href);note('Đã sao chép link mời.');}
    catch{input.focus();input.select();note('Đã chọn link. Bấm Ctrl+C để sao chép.');}
  });
  bind('edit-room',()=>{editingRoom=true;render();$('mode').focus();});
  render();
}
async function joinRoom(code){
  if(!session){roomCode=code;authDialog('login');return;}
  const room=await api('room_info',{code});
  const confirm=room.mode!=='full_ai'||window.confirm('Bạn đồng ý dùng '+modes[room.mode]+' trong ván '+room.minutes+' phút?');
  if(!confirm)return;
  const game=await api('join',{code,confirm:room.mode==='full_ai'&&confirm});
  localStorage.setItem('dragon-game-'+userId(),game.id);
  await loadGame(game.id);
  roomCode=null;history.replaceState(null,'',location.pathname);
}
bind('create-room',()=>startRoom());
bind('join-form',e=>{e.preventDefault();const code=new FormData(e.target).get('code').trim();return joinRoom(code);},'submit');
bind('invites',e=>{const {invite,decline}=e.target.dataset;if(invite)return joinRoom(invite);if(decline)return api('decline',{code:decline}).then(sync);});
bind('minutes',e=>{if(e.target.dataset.minutes){minutes=Number(e.target.dataset.minutes);render();}});
bind('mode',()=>{if($('mode').value==='blitz')minutes=3;$('consent').checked=false;render();},'change');
bind('online-mode',()=>{if(!match)selectMode('online');});
bind('train-mode',()=>selectMode('training'));
bind('analysis-mode',()=>selectMode('analysis'));
bind('game-actions',async e=>{
  const action=e.target.dataset.game;
  if(!action)return;
  if(action==='leave'){localStorage.removeItem('dragon-game-'+userId());selectMode('online');return;}
  if(action==='rematch')return startRoom(match.white_id===userId()?match.black_id:match.white_id,{mode:match.mode,minutes:match.minutes,color:mine()==='w'?'b':'w'});
  if(action==='resign'&&!window.confirm('Đầu hàng và kết thúc ván?'))return;
  await gameCommand(action);
});
function authDialog(kind='login'){
  const signup=kind==='signup',reset=kind==='reset',recover=kind==='recover',signed=kind==='profile';
  if(signed){
    dialog('<form id="profile-form"><label>Tên hiển thị<input name="name" value="'+esc(profile?.display_name??'')+'" required maxlength="40"></label><label>Địa chỉ avatar HTTPS<input name="avatar" type="url" value="'+esc(profile?.avatar_url??'')+'"></label><button class="solid">Lưu hồ sơ</button></form><div class="wrap"><button id="logout">Đăng xuất</button><span>'+esc(role==='owner'?'Owner':'Player')+' · Elo '+(ratings[userId()]?.elo??1200)+'</span></div>','Hồ sơ cá nhân');
    bind('profile-form',async e=>{e.preventDefault();await api('profile',Object.fromEntries(new FormData(e.target)));await directory();render();$('dialog').close();note('Đã lưu hồ sơ.');},'submit');
    bind('logout',async()=>{result(await db.auth.signOut());$('dialog').close();});
    return;
  }
  dialog('<form id="auth-form">'+(signup?'<label>Tên người chơi<input name="name" required maxlength="40" autocomplete="nickname"></label>':'')+
   (!recover?'<label>Email<input type="email" name="email" autocomplete="email" required></label>':'')+
   (!reset?'<label>Mật khẩu'+(recover?' mới':'')+'<input name="password" type="password" minlength="8" autocomplete="'+(signup||recover?'new-password':'current-password')+'" required></label>':'')+
   '<button class="solid">'+(signup?'Đăng ký':reset?'Gửi email đặt lại':recover?'Lưu mật khẩu':'Đăng nhập')+'</button></form>'+
   (!recover?'<div class="wrap"><button data-auth="'+(kind==='login'?'signup':'login')+'">'+(kind==='login'?'Tạo tài khoản':'Đăng nhập')+'</button>'+(reset?'':'<button data-auth="reset">Quên mật khẩu</button>')+'</div>':''),signup?'Đăng ký':reset||recover?'Đặt lại mật khẩu':'Đăng nhập');
  $('dialog-content').querySelectorAll('[data-auth]').forEach(b=>b.onclick=()=>authDialog(b.dataset.auth));
  bind('auth-form',async e=>{
    e.preventDefault();
    const {email,password,name}=Object.fromEntries(new FormData(e.target)),b=e.target.querySelector('button');
    b.disabled=true;
    try{
      if(signup){
        const res=result(await db.auth.signUp({email,password,options:{data:{display_name:name},emailRedirectTo:startRedirect()}}));
        note(res.session?'Đã tạo tài khoản.':'Nếu tài khoản mới cần xác nhận, hãy kiểm tra email. Nếu tài khoản đã xác nhận, hãy chọn Đăng nhập.');
      }else if(reset){result(await db.auth.resetPasswordForEmail(email,{redirectTo:resetRedirect()}));note('Kiểm tra hộp thư để đặt lại mật khẩu.');}
      else if(recover){result(await db.auth.updateUser({password}));history.replaceState(null,'',location.pathname);note('Đã đổi mật khẩu.');}
      else result(await db.auth.signInWithPassword({email,password}));
      $('dialog').close();
    } finally{b.disabled=false;}
  },'submit');
}
bind('account',()=>authDialog(session?'profile':'login'));
async function showAnnouncement(){
  const row=result(await db.from('dragon_settings').select('announcement').eq('id',true).single());
  $('announcement').textContent=row.announcement;
  $('announcement').hidden=!row.announcement;
}
async function showPage(next,load=true){
  page=next;
  $('play').hidden=page!=='play';$('listing').hidden=page==='play';
  document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('current',b.dataset.page===page));
  if(page==='play'||!load)return;
  const listing=$('listing');
  const header={rank:'Bảng xếp hạng Classic',history:'Lịch sử thi đấu',friends:'Bạn bè',admin:'Bảng quản trị Owner'}[page];
  listing.innerHTML='<h2>'+esc(header)+'</h2><p>'+(session?'Đang tải…':'Hãy đăng nhập để xem mục này.')+'</p>';
  if(!session)return;
  const title='<h2>'+esc(header)+'</h2>';
  if(next==='rank'){
    await directory();if(page!==next)return;
    const sorted=Object.values(ratings).sort((a,b)=>b.elo-a.elo||b.games_played-a.games_played);
    listing.innerHTML=title+(sorted.length?sorted.map((r,i)=>'<div class="list-row"><span>'+(i+1)+'. '+avatarName(r.user_id)+'</span><b>'+r.elo+' Elo · '+r.games_played+' ván</b></div>').join(''):'<p>Chưa có dữ liệu.</p>');
  }
  if(next==='history'){
    const games=result(await db.from('games').select('*').order('created_at',{ascending:false}).limit(60));
    if(page!==next)return;
    listing.innerHTML=title+(games.length?games.map(g=>'<div class="list-row"><span>'+esc(names[g.white_id]?.display_name??'Trắng')+' — '+esc(names[g.black_id]?.display_name??'Đen')+' · '+gameModeLabel(g.mode,g.minutes)+' · '+(g.result??reasons[g.reason]??'Đang đấu')+'</span><button data-open-game="'+g.id+'">'+(g.status==='active'?'Vào lại':'Xem ván')+'</button></div>').join(''):'<p>Chưa có trận đấu trực tuyến.</p>');
  }
  if(next==='friends'){
    const friends=result(await db.from('dragon_friends').select('*'));
    await directory();if(page!==next)return;
    const existing=new Set(friends.map(f=>f.sender===userId()?f.recipient:f.sender));
    listing.innerHTML=title+'<h3>Danh sách và lời mời</h3>'+(friends.length?friends.map(f=>{
      const target=f.sender===userId()?f.recipient:f.sender;
      return '<div class="list-row"><span>'+avatarName(target)+(f.accepted?'':' · Đang chờ')+'</span><div class="wrap">'+(f.accepted?'<button data-friend-action="invite" data-target="'+target+'">Mời đấu</button>':f.recipient===userId()?'<button data-friend-action="accept_friend" data-target="'+target+'">Kết bạn</button>':'')+'<button data-friend-action="remove_friend" data-target="'+target+'">Xóa</button></div></div>';
    }).join(''):'<p>Chưa có bạn bè.</p>')+'<h3>Tìm người chơi</h3><input id="friend-search" placeholder="Nhập tên người chơi" aria-label="Tìm người chơi"><div id="friend-results"></div>';
    const draw=()=>{
      const q=$('friend-search').value.trim().toLocaleLowerCase('vi');
      $('friend-results').innerHTML=Object.values(names).filter(p=>p.id!==userId()&&!existing.has(p.id)&&p.display_name.toLocaleLowerCase('vi').includes(q)).slice(0,25).map(p=>'<div class="list-row"><span>'+avatarName(p.id)+'</span><button data-friend-action="friend" data-target="'+p.id+'">Gửi lời mời</button></div>').join('')||'<p>Chưa tìm thấy người chơi.</p>';
    };
    $('friend-search').oninput=draw;draw();
  }
  if(next==='admin'){
    const info=await api('admin_overview');
    if(page!==next)return;
    listing.innerHTML=title+'<p>'+info.online+' trực tuyến · '+info.playersCount+' tài khoản · '+info.gamesCount+' trận</p><h3>Thông báo trang chủ</h3><form id="settings-form"><textarea name="announcement" maxlength="300" aria-label="Thông báo">'+esc($('announcement').textContent)+'</textarea><button class="solid">Lưu thông báo</button></form>'+
    '<h3>Người chơi</h3>'+info.players.map(p=>'<div class="list-row"><span>'+esc(p.display_name)+(p.locked?' · Đã khóa':'')+'</span>'+(p.id!==userId()?'<div class="wrap"><button data-admin="admin_lock" data-target="'+p.id+'" data-locked="'+(!p.locked)+'">'+(p.locked?'Mở khóa':'Khóa')+'</button><button data-admin="admin_role" data-target="'+p.id+'" data-role="owner">Cấp Owner</button><button data-admin="admin_role" data-target="'+p.id+'" data-role="player">Đặt Player</button></div>':'')+'</div>').join('')+
    '<h3>Trận gần đây</h3>'+info.games.map(g=>'<div class="list-row"><span>'+esc(g.id)+'</span><span>'+modes[g.mode]+' · '+(g.result??reasons[g.reason]??'Đang đấu')+'</span>'+(g.status==='active'?'<button data-void-game="'+g.id+'">Hủy trận</button>':'')+'</div>').join('')+
    '<h3>Nhật ký quản trị</h3>'+info.logs.map(l=>'<div class="list-row"><span>'+esc(l.action)+' · '+esc(l.details.target??l.details.game_id??'Cấu hình')+(l.details.reason?' · '+esc(l.details.reason):'')+'</span><time>'+esc(new Date(l.created_at).toLocaleString('vi-VN'))+'</time></div>').join('');
    bind('settings-form',async e=>{e.preventDefault();await api('admin_settings',Object.fromEntries(new FormData(e.target)));await showAnnouncement();note('Đã lưu thông báo.');},'submit');
  }
}
function avatarName(id){
  const p=names[id], avatar=safeAvatar(p?.avatar_url);
  return (avatar?'<img alt="" referrerpolicy="no-referrer" src="'+esc(avatar)+'">':'')+esc(p?.display_name??'Kỳ thủ');
}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>showPage(b.dataset.page).catch(error));
bind('listing',async e=>{
  const {openGame,friendAction,target,admin,role:nextRole,locked,voidGame}=e.target.dataset;
  if(voidGame){
    dialog('<form id="void-form"><p>Hai người chơi sẽ thấy trận đã hủy. Elo giữ nguyên.</p><label>Lý do hủy<input name="reason" required maxlength="200"></label><button class="solid">Xác nhận hủy trận</button></form>','Hủy trận đang diễn ra');
    bind('void-form',async event=>{
      event.preventDefault();
      await api('admin_void_match',{game:voidGame,reason:new FormData(event.target).get('reason')});
      $('dialog').close();
      await showPage('admin');
      note('Đã hủy trận và ghi nhật ký.');
    },'submit');
    return;
  }
  if(openGame){await loadGame(openGame);if(gameId()===openGame)await showPage('play',false);return;}
  if(friendAction==='invite')return startRoom(target);
  if(friendAction){await api(friendAction,{target});return showPage('friends');}
  if(admin&&window.confirm('Xác nhận thay đổi quyền hoặc trạng thái tài khoản?')){
    await api(admin,{target,role:nextRole,locked:locked==='true'});
    return showPage('admin');
  }
});
document.documentElement.dataset.theme=localStorage.getItem('theme')||'dark';
bind('theme',()=>{
  const t=document.documentElement.dataset.theme==='dark'?'light':'dark';
  document.documentElement.dataset.theme=t;localStorage.setItem('theme',t);
});
function network(){
  $('network').textContent=navigator.onLine?'Có kết nối':'Mất kết nối';renderTurn();
}
window.addEventListener('online',()=>{network();if(session)void sync().catch(error);});
window.addEventListener('offline',network);
let initializedUser;
db.auth.onAuthStateChange((event,current)=>{
  session=current;
  if(event==='PASSWORD_RECOVERY')setTimeout(()=>authDialog('recover'),0);
  const uid=current?.user.id;
  if(uid===initializedUser)return;
  initializedUser=uid;
  setTimeout(async()=>{
    try{
      if(uid!==userId())return;
      if(!uid){
        role='player';profile=null;names={};ratings={};pendingRoom=null;
        $('room-info').hidden=true;$('invites').replaceChildren();
        selectMode('online');realtime();await showPage('play');return;
      }
      role=(await api('me')).role;await directory();
      if(uid!==userId())return;
      realtime();render();await sync();
      if(roomCode){await joinRoom(roomCode);return;}
      const saved=localStorage.getItem('dragon-game-'+uid);
      const room=localStorage.getItem('dragon-room-'+uid);
      if(room){
        const data=result(await db.from('game_invites').select('*').eq('id',room).maybeSingle());
        if(data?.status==='pending'&&Date.now()-Date.parse(data.created_at)<86400000){
          pendingRoom=data;displayRoom(data);
          if(saved){
            const live=result(await db.from('games').select('id,status').eq('id',saved).maybeSingle());
            if(live?.status==='active')await loadGame(live.id);
          }
          return;
        }
        else if(data?.game_id&&data.game_id!==saved){await loadGame(data.game_id);return;}
      }
      if(saved){
        const game=result(await db.from('games').select('id,status').eq('id',saved).maybeSingle());
        if(game)await loadGame(game.id);
      }
    }catch(err){error(err);}
  },0);
});
network();render();void showAnnouncement().catch(()=>{});
if(roomCode)$('join-form').elements.code.value=roomCode;
setInterval(clocks,250);
setInterval(()=>{
  if(!session||!navigator.onLine)return;
  if(pendingRoom)void sync().catch(()=>{});
  else if(match?.status==='active'&&(!realtimeReady||chess.turn()!==mine()))void loadGame(match.id).catch(()=>{});
},2500);
setInterval(()=>{if(session&&navigator.onLine)void sync().catch(()=>{});},12000);
setInterval(()=>{if(session&&navigator.onLine&&!document.hidden)void api('me').catch(()=>{});},90000);
