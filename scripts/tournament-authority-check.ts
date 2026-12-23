import { fixtureSession } from './security-test-session';
// Four real authenticated clients, unchanged live engines, normal controls and authoritative receipts.
// Only Coin funding is seeded. All matches and payouts run through the public tournament flow.
import { tournamentTestDatabase } from './tournament-test-database';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { io as connect, type Socket } from 'socket.io-client';
import { pool } from '../packages/server/src/db/client';
import { attachMatchmaking } from '../packages/server/src/matchmaking';
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence';
import { readPlayerInstance } from '../packages/server/src/competitions/playerReadModel';
import { COIN_TOURNAMENT_ENTRY_COINS } from '../packages/server/src/competitions/tournamentRules';
import type { AuthorityBinding, AuthoritySnapshot } from '@derasarium/shared';
let passes=0,failures=0,cleanup:(()=>Promise<void>)|undefined;
function check(label:string,ok:unknown){console.log(`${ok?'PASS':'FAIL'} ${label}`);ok?passes++:failures++;}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function until(fn:()=>Promise<boolean>|boolean,timeout=120000){const end=Date.now()+timeout;while(!await fn()){if(Date.now()>end)throw Error('Tournament acceptance timeout');await sleep(300)}}
function once(s:Socket,event:string,timeout=45000):Promise<any>{return new Promise((resolve,reject)=>{const handler=(p:any)=>{clearTimeout(timer);resolve(p)},timer=setTimeout(()=>{s.off(event,handler);reject(Error(`Timed out ${event}`))},timeout);s.once(event,handler)})}
const users=Array.from({length:4},(_,i)=>`live_bracket_player_${i}`);
let server:ReturnType<typeof createServer>,io:ReturnType<typeof attachMatchmaking>,url='';
const sockets=new Map<string,Socket>(), heldReadyUsers=new Set<string>();
const bindings=new Map<string,AuthorityBinding>(),frames=new Map<string,AuthoritySnapshot>(),seenSessions=new Set<string>(),errors:string[]=[],outcomes:any[]=[];
let activeInstance:string|null=null;
async function boot(){server=createServer();io=attachMatchmaking(server,{authorityOptions:{capTicks:240,countdownMs:1500,seedFactory:()=>127}});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));url=`http://127.0.0.1:${(server.address() as any).port}`;}
async function client(userId:string){
  const s=connect(url,{transports:['websocket'],auth:{token:(await fixtureSession(userId))},autoConnect:false,reconnection:false});sockets.set(userId,s);let seq=0,hardDropped=false;
  s.on('authority:probe',ack=>ack());
  s.on('authority:session',(b:AuthorityBinding)=>{bindings.set(userId,b);seenSessions.add(b.sessionId);frames.delete(userId);seq=0;hardDropped=false;if(!heldReadyUsers.has(userId))s.emit('authority:ready',b)});
  s.on('authority:snapshot',(f:AuthoritySnapshot)=>{if(f.sessionId===bindings.get(userId)?.sessionId)frames.set(userId,f)});
  s.on('authority:outcome',p=>{outcomes.push({...p,userId});if(p.matchId===bindings.get(userId)?.matchId){bindings.delete(userId);frames.delete(userId)}});
  s.on('authority:error',p=>{errors.push(p.code)});
  const send=setInterval(()=>{
    const b=bindings.get(userId),f=frames.get(userId);if(!s.connected||!b||!f||f.state!=='ACTIVE'||!f.startAt||f.serverTime<f.startAt)return;
    const opponent=[...bindings.entries()].find(([id,other])=>id!==userId&&other.matchId===b.matchId)?.[0];
    const attacking=opponent!==undefined&&userId<opponent;
    const input={...b,seq:++seq,snapshot:f.seq};
    if(b.gameId==='prism-drop'){
      const hardDrop=attacking&&!hardDropped;
      hardDropped||=hardDrop;
      s.emit('authority:controls',{...input,hardDrop,softDrop:attacking});
    }else{
      const direction=seq%4;
      s.volatile.emit('authority:controls',{...input,moveLeft:attacking&&direction===0,moveDown:attacking&&direction===1,
        moveRight:attacking&&direction===2,moveUp:attacking&&direction===3});
    }
  },50);
  s.on('disconnect',()=>clearInterval(send));
  const connected=once(s,'connect');s.connect();await connected;
  if(activeInstance)s.emit('authority:resume',{instanceId:activeInstance});
  return s;
}
async function readySemifinal(instanceId:string,position:number){
  const {rows:[semifinal]}=await pool.query<{id:string;match_id:string}>(`SELECT b.id,r.match_id FROM competition_bracket_matches b
    JOIN competition_authority_runs r ON r.bracket_match_id=b.id
    WHERE b.instance_id=$1 AND b.round=1 AND b.position=$2 AND r.terminal_at IS NULL`,[instanceId,position]);
  const players=users.filter(user=>bindings.get(user)?.matchId===semifinal.match_id);
  if(players.length!==2)throw Error(`Missing authority bindings for semifinal ${position}`);
  for(const user of players){
    heldReadyUsers.delete(user);
    sockets.get(user)!.emit('authority:ready',bindings.get(user));
  }
  return semifinal.id;
}
async function reconnectBetweenRounds(instanceId:string,semifinalId:string){
  let winner='';
  await until(async()=>{
    const result=await pool.query<{winner_user_id:string}>("SELECT winner_user_id FROM competition_bracket_matches WHERE id=$1 AND state='COMPLETE'",[semifinalId]);
    winner=result.rows[0]?.winner_user_id??'';
    return Boolean(winner);
  });
  sockets.get(winner)!.disconnect();
  bindings.delete(winner);
  frames.delete(winner);
  const view=(await readPlayerInstance(instanceId,winner))?.tournament;
  const final=view?.matches.find(match=>match.round===2);
  const finalRuns=await pool.query('SELECT 1 FROM competition_authority_runs WHERE bracket_match_id=$1',[final?.id]);
  check('first finalist disconnects while the final waits for its second player',
    view?.playerState==='WAITING'&&final?.status==='WAITING'&&final.players[0]===winner&&final.players[1]===null&&finalRuns.rowCount===0);
  await readySemifinal(instanceId,1);
  let finalRun:{match_id:string;session_id:string}|undefined;
  await until(async()=>{
    const result=await pool.query<{match_id:string;session_id:string}>(`SELECT r.match_id,s.id AS session_id FROM competition_authority_runs r
      JOIN competition_bracket_matches b ON b.id=r.bracket_match_id
      JOIN competition_authority_sessions s ON s.run_id=r.id
      WHERE b.instance_id=$1 AND b.round=2 AND s.user_id=$2 AND s.status='CREATED'`,[instanceId,winner]);
    finalRun=result.rows[0];
    return Boolean(finalRun);
  });
  await until(()=>users.some(user=>user!==winner&&bindings.get(user)?.matchId===finalRun?.match_id));
  const alreadyBound=seenSessions.has(finalRun!.session_id);
  await client(winner);
  await until(()=>bindings.get(winner)?.sessionId===finalRun?.session_id);
  check('reconnected finalist receives its fresh final session',!alreadyBound&&bindings.get(winner)?.matchId===finalRun?.match_id);
}
async function main(){
  cleanup=await tournamentTestDatabase();await ensureCoinTournamentCatalog();
  process.env.ENABLE_COIN_TOURNAMENTS='true';
  for(const id of users){await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)",[id]);
    await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'live_tournament_fixture')",
      [randomUUID(),id,2*COIN_TOURNAMENT_ENTRY_COINS]);
  }
  await boot();for(const id of users)await client(id);
  for(const game of ['prism-drop','2048-blitz']){
    const product=(await pool.query("SELECT template_id,terms FROM competition_products WHERE game_id=$1 AND provenance='COINS' AND product='STANDARD' AND (terms->>'capacity')::int=4",[game])).rows[0];
    const startSessions=seenSessions.size;outcomes.length=0;
    if(game==='prism-drop')for(const user of users)heldReadyUsers.add(user);
    for(const s of sockets.values()){const joined=once(s,'competition:joined');s.emit('competition:join',{templateId:product.template_id});const receipt=await joined;activeInstance=receipt.instanceId;}
    const id=activeInstance!;
    let firstSemifinal:string|undefined;
    if(game==='prism-drop'){
      await until(()=>users.every(user=>bindings.get(user)?.instanceId===id));
      firstSemifinal=await readySemifinal(id,0);
    }
    await until(()=>[...frames.values()].some(f=>f.state==='ACTIVE'&&f.tickCount>5));
    check(`${game} two live semifinal authority runs`,(await pool.query(`SELECT count(*)::int n FROM competition_authority_runs r
      JOIN competition_bracket_matches b ON b.id=r.bracket_match_id WHERE r.instance_id=$1 AND b.round=1`,[id])).rows[0].n===2);
    check(`${game} no payout before final`,(await pool.query('SELECT 1 FROM coin_tournament_settlements WHERE competition_instance_id=$1',[id])).rowCount===0);
    if(game==='prism-drop'){
      process.env.ENABLE_COIN_TOURNAMENTS='false';const socket=sockets.get(users[0])!;const blocked=once(socket,'competition:error');socket.emit('competition:join',{templateId:product.template_id});check('action switch rejects new join during tournament',Boolean((await blocked).code));
      await reconnectBetweenRounds(id,firstSemifinal!);
    }else{
      await until(async()=>(await pool.query("SELECT count(*)::int n FROM competition_bracket_matches WHERE instance_id=$1 AND round=1 AND state='COMPLETE'",[id])).rows[0].n===2);
      const seed=(await pool.query('SELECT seeded_order FROM competition_tournaments WHERE instance_id=$1',[id])).rows[0].seeded_order;
      let finalMatchId:string|undefined;
      await until(async()=>{finalMatchId=(await pool.query('SELECT r.match_id FROM competition_authority_runs r JOIN competition_bracket_matches b ON b.id=r.bracket_match_id WHERE r.instance_id=$1 AND b.round=2 ORDER BY r.created_at DESC LIMIT 1',[id])).rows[0]?.match_id;return Boolean(finalMatchId)});
      await until(()=>[...frames.entries()].some(([user,f])=>bindings.get(user)?.matchId===finalMatchId&&f.state==='ACTIVE'&&f.tickCount>=10));
      check('2048 Blitz restart interrupts a genuinely active final',[...frames.entries()].some(([user,f])=>bindings.get(user)?.matchId===finalMatchId&&f.tickCount>=10&&f.tickCount<240));
      // Render drains transports before its shutdown signal reaches the owner.
      // Reproduce that ordering, not only an in-process io.close().
      for(const s of sockets.values())s.disconnect();await sleep(150);
      check('transport drain before shutdown preserves the active final during reconnect grace',(await pool.query('SELECT state FROM competition_tournaments WHERE instance_id=$1',[id])).rows[0].state==='PLAYING'&&(await pool.query('SELECT state FROM competition_bracket_matches WHERE instance_id=$1 AND round=2',[id])).rows[0].state==='ACTIVE');
      await new Promise<void>(r=>io.close(()=>r()));sockets.clear();bindings.clear();frames.clear();
      await sleep(2500);await boot();for(const user of users)await client(user);
      check('2048 Blitz restart preserves finished semifinals and seeding',(await pool.query("SELECT count(*)::int n FROM competition_bracket_matches WHERE instance_id=$1 AND round=1 AND state='COMPLETE'",[id])).rows[0].n===2&&JSON.stringify((await pool.query('SELECT seeded_order FROM competition_tournaments WHERE instance_id=$1',[id])).rows[0].seeded_order)===JSON.stringify(seed));
    }
    await until(async()=>['SETTLED','VOIDED'].includes((await pool.query('SELECT state FROM competition_tournaments WHERE instance_id=$1',[id])).rows[0].state));
    const root=(await pool.query('SELECT * FROM competition_tournaments WHERE instance_id=$1',[id])).rows[0];
    const runs=(await pool.query(`SELECT r.*,d.kind,d.winner_user_id,d.applied_at FROM competition_authority_runs r JOIN competition_authority_decisions d ON d.run_id=r.id WHERE r.instance_id=$1`,[id])).rows;
    const results=(await pool.query(`SELECT v.* FROM competition_authority_results v JOIN competition_authority_sessions s ON s.id=v.session_id JOIN competition_authority_runs r ON r.id=s.run_id WHERE r.instance_id=$1`,[id])).rows;
    check(`${game} genuine multi-round final settles`,root.state==='SETTLED'&&Boolean(root.winner_user_id));
    check(`${game} all three bracket matches complete`,(await pool.query("SELECT count(*)::int n FROM competition_bracket_matches WHERE instance_id=$1 AND state='COMPLETE'",[id])).rows[0].n===3);
    check(`${game} server authority determines every round`,runs.filter(r=>['WIN','FORFEIT'].includes(r.kind)).length===3&&runs.every(r=>r.applied_at));
    if(game==='2048-blitz')check('active-final restart rematches under a fresh fenced attempt',runs.some(r=>r.kind==='VOID')&&(await pool.query('SELECT attempt FROM competition_bracket_matches WHERE instance_id=$1 AND round=2',[id])).rows[0].attempt===2);
    check(`${game} live receipt provenance`,results.length>=6&&results.every(r=>r.ticks>0&&['CAP_REACHED','COLLISION'].includes(r.reason)));
    check(`${game} final uses fresh authority sessions`,seenSessions.size-startSessions>=6);
    const settlement=(await pool.query('SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1',[id])).rows;
    check(`${game} one frozen final payout`,settlement.length===1&&settlement[0].outcome==='SETTLED'&&settlement[0].winner_user_id===root.winner_user_id&&settlement[0].total_awarded_coins===product.terms.prizeMinor);
    const captures=(await pool.query("SELECT user_id,amount_coins FROM coin_tournament_reservations WHERE competition_instance_id=$1 AND status='CAPTURED'",[id])).rows;
    check(`${game} each entry captured once`,captures.length===users.length&&users.every(user=>captures.some(r=>r.user_id===user&&r.amount_coins===product.terms.entryMinor)));
    const payouts=(await pool.query('SELECT user_id,amount FROM ledger_entries WHERE reason=$1',[`coin_tournament_prize:${id}`])).rows;
    check(`${game} Coin ledger credits only the winner with the captured pot`,payouts.length===1&&payouts[0].user_id===root.winner_user_id&&
      Number(payouts[0].amount)===captures.reduce((total,capture)=>total+capture.amount_coins,0));
    check(`${game} synthetic live acceptance earns no qualification`,(await pool.query('SELECT count(*)::int n FROM competition_qualification_events WHERE instance_id=$1',[id])).rows[0].n===0);
    const view=await readPlayerInstance(id,root.winner_user_id);check(`${game} refresh reads champion and final`,view?.tournament?.playerState==='CHAMPION'&&view.tournament.matches.length===3);
    console.log('ACCEPTANCE_EVIDENCE',JSON.stringify({game,instanceId:id,winnerUserId:root.winner_user_id,finalRunId:root.final_run_id,authorityRuns:runs.map(r=>({id:r.id,kind:r.kind,bracketMatchId:r.bracket_match_id})),scores:results.map(r=>({score:r.score,ticks:r.ticks,reason:r.reason})),prizeMinor:product.terms.prizeMinor}));
    process.env.ENABLE_COIN_TOURNAMENTS='true';activeInstance=null;
  }
  console.log('AUTHORITY_CODES',JSON.stringify([...new Set(errors)]));
  check('no integrity or persistence errors',errors.every(e=>['SESSION_UNAVAILABLE','SESSION_TERMINAL','RESUME_RATE','NOT_ACTIVE','INPUT_STALE','INPUT_SEQUENCE'].includes(e)));
}
main().catch(e=>{console.error(e);failures++}).finally(async()=>{for(const s of sockets.values())s.disconnect();if(io)await new Promise<void>(r=>io.close(()=>r()));if(cleanup)await cleanup();console.log(`Tournament live authority: ${passes} PASS, ${failures} FAIL`);process.exitCode=failures?1:0});
