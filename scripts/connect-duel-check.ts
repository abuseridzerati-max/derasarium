import { TurnBasedPvpRuntime, connect4PvpAdapter as adapter } from "../packages/server/src/matchmaking/turnBasedPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";
import type { TurnMatchEndedPayload } from "@derasarium/shared";
import { findWinningCells } from "../games/connect-4/engine";

function check(label: string, ok: boolean) {
  if (!ok) throw Error(label);
  console.log("PASS " + label);
}

let lines = 0;
for (let cell = 0; cell < 42; cell++) for (const step of [1, 6, 7, 8]) {
  if (cell + step * 3 >= 42 || (step === 6 ? cell % 7 < 3 : step !== 7 && cell % 7 > 3)) continue;
  const line = [0,1,2,3].map(n => cell + step*n);
  for (const player of [1,2] as const) {
    const board = Array.from({length:42}, (_,i) => line.includes(i) ? player : 0);
    if (findWinningCells(board, player)?.join() !== line.join()) throw Error("winning line " + line);
  }
  lines++;
}
check("69 winning windows for both colors", lines === 69);
const full = adapter.createInitialState(0);
for(let i=0;i<6;i++) adapter.applyMove(full,adapter.getActiveTurn(full),{col:0});
check("full or malformed columns preserve turn", [0,-1,7,1.5,"3",null].every(col => !adapter.applyMove(full,"p1",{col}).ok) && full.turnNumber===6);
const rt = new TurnBasedPvpRuntime();
const realNow = Date.now;
let now = 100000;
function room(id:string, mode:"Friend"|"Tournament"|"PvP"="Tournament", instanceId?:string) {
  const ends: TurnMatchEndedPayload[] = [];
  let resolutions=0;
  function player(userId:string) {
    return {connected:true,data:{userId},emit(k:string,p:TurnMatchEndedPayload){if(k==="turn_match:ended") ends.push(p)}} as unknown as MatchmakingSocket;
  }
  const p1=player("a"), p2=player("b");
  rt.startSession({matchId:id,mode,instanceId,gameId:"connect-4",seed:1,initialClockMs:90000,incrementMs:2000,
    p1:{userId:"a",username:"A",socket:p1},p2:{userId:"b",username:"B",socket:p2},onComplete:()=>{resolutions++}});
  const state=()=>rt.getStateForUser(id,"a")!;
  const drop=(socket:MatchmakingSocket,col:number,ply=state().connect!.revision)=>rt.handleMove(socket,{matchId:id,move:{col,ply}});
  const play=(cols:string)=>{for(const c of cols)drop(state().activeTurn==="p1"?p1:p2,Number(c))};
  return {p1,p2,play,ends,state,drop,player,settled:()=>resolutions};
}
try {
  Date.now=()=>now;
  const duel=room("pair");
  now+=2500;
  check("tournament ignores caller clock override and grants start grace",duel.state().p1ClockMs===60000 && duel.state().connect?.incrementMs===0);
  duel.play("01");
  duel.drop(duel.p1,0,0);
  check("old revision rejected on same seat's next turn",duel.state().turnNumber===2);
  duel.play("01010");
  const half=duel.state().connect!;
  check("first win never settles and swaps starter",half.games[0].winner==="p1" && half.starter==="p2" && half.transitionMs===5000 && duel.settled()===0);
  duel.drop(duel.p2,1);
  check("no drop during intermission",duel.state().turnNumber===0);
  now+=5100;
  duel.drop(duel.p2,1,0);
  check("stale first board cannot play on second",duel.state().turnNumber===0 && duel.state().p2ClockMs===59900);
  duel.play("10101020");
  check("same account wins both colors, one decision",duel.ends[0].winnerSeat==="p1" && duel.ends.length===2 && duel.settled()===1 && !rt.hasSession("pair"));
  check("immutable complete replay with per-move time",half.moves.length===0 && duel.ends[0].finalState.connect?.games[1].times[0]===100);
  const draw="212063665211135425002130206413034364456455";
  const last="642432610053134653124426601436210553200515";
  const final=room("full");
  final.play(draw);
  now+=5001;
  final.play(last);
  check("half point plus win on square 42 beats draw",final.ends[0].finalState.connect?.games[0].reason==="draw" && final.ends[0].winnerSeat==="p1");
  const tied=room("tied");
  tied.play("0101010");now+=5000;tied.play("0101010");
  check("split wins return one draw for bracket replay", tied.ends[0].reason==="draw" && tied.ends[0].winnerSeat===null && tied.settled()===1);
  const clock=room("clock");
  now+=63001;clock.drop(clock.p1,1);
  check("expired clock loses only game one",clock.state().connect?.games[0].winner==="p2" && clock.settled()===0);
  now+=65001;clock.drop(clock.p2,2);
  check("two flags by opposing players tie",clock.ends[0].reason==="draw");
  const reconnect=room("resume");
  reconnect.play("0101010");now+=5100;
  const replacement=reconnect.player("b");
  rt.rebindSocket("resume","b",replacement);
  reconnect.drop(reconnect.p2,6);
  reconnect.drop(replacement,4);
  check("rebound controller retains score, clocks and board",reconnect.state().connect?.games.length===1 && reconnect.state().turnNumber===1 && reconnect.state().lastMove?.col===4);
  rt.forfeitByDisconnect("resume","a");rt.handleResign(replacement,{matchId:"resume"});
  check("disconnect forfeits duel exactly once",reconnect.settled()===1 && reconnect.ends[0].winnerSeat==="p2" && reconnect.ends[0].reason==="disconnect");
  const friend=room("friend","Friend");
  friend.play("0");
  check("only friend can override clock and increment",friend.state().p1ClockMs===92000);
  friend.play("101010");
  check("friend is single game", friend.ends[0].winnerSeat==="p1");
  const ranked=room("public","PvP");ranked.play("0101010");
  check("regular public match single 60+0",ranked.ends[0].finalState.connect?.initialMs===60000 && ranked.ends[0].finalState.connect?.incrementMs===0);
  const fixed=room("override","Friend","bracket");
  check("friend metadata cannot override authority rules",fixed.state().connect?.tournament===true && fixed.state().p1ClockMs===60000);
  rt.handleResign(fixed.p1,{matchId:"override"});
  check("explicit resignation ends whole duel", fixed.ends[0].reason==="resignation" && fixed.settled()===1);
} finally {
  Date.now=realNow;
  rt.close();
}
