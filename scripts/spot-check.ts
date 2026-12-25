import { strict as assert } from "node:assert";
import type { SpotTarget } from "@derasarium/shared";
import { spotRank, playerPoints } from "../packages/server/src/spot/scoring";
import { SpotGame, readSpotImage } from "../packages/server/src/spot/engine";
import { SpotPvpRuntime, type SpotMatchCompletion } from "../packages/server/src/matchmaking/spotPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

const clock = Date.now;
let now = clock();
Date.now = () => now;
const names = {p1:"One",p2:"Two"};
const game = new SpotGame("match",names);
const runtime = new SpotPvpRuntime();
try {
  const scenes = new Set<string>();
  for (let round=0;round<5;round++) {
    const initial = game.state("p1");
    const {roundId,matchId,imageA,scene} = initial;
    scenes.add(scene);
    assert.equal(initial.roundIndex,round);
    assert.equal(initial.phase,"loading");
    assert.equal(initial.remainingMs,10000);
    assert.equal(initial.solutions.length,0);
    assert.equal(game.state("p2").imageA,imageA);
    const key = imageA.split("/").at(-2)!;
    assert.ok(readSpotImage(key,"a")?.length);
    game.ready("p1",roundId);
    game.ready("p2","stale");
    assert.equal(game.state("p1").phase,"loading");
    game.ready("p2",roundId);
    assert.equal(game.state("p1").remainingMs,45000);
    const targets=(game as unknown as {targets: SpotTarget[]}).targets;
    assert.equal(targets.length,5);
    const tap={matchId,roundId,tapId:"one",...targets[0]!};
    assert.ok(game.tap("p1",{...tap,x:NaN}));
    assert.ok(game.tap("p1",{...tap,roundId:"old"}));
    targets.forEach((target,i)=>{
      now+=300;
      assert.equal(game.tap("p1",{...tap,...target,tapId:String(i)}),undefined);
      if (!i) {
        assert.equal(game.state("p2").found.length,0);
        assert.equal(game.state("p2").solutions.length,0);
        assert.ok(game.tap("p1",{...tap,x:0,y:0}));
        assert.equal(game.tap("p1",{...tap,tapId:"0"}),undefined);
      }
      now+=300;
      if (!i) assert.equal(game.tap("p1",tap),"Already found.");
      assert.equal(game.tap("p2",{...tap,...target,tapId:String(i)}),undefined);
    });
    assert.equal(game.state("p1").phase,"reveal");
    assert.equal(game.state("p1").solutions.length,5);
    assert.equal(game.state("p1").yourScore,500*(round+1));
    if (round===4) game.forfeit("p1","disconnect");
    now+=4999;
    assert.equal(game.advance(),false);
    now++;
    assert.equal(game.advance(),true);
    if (round<4) assert.equal(readSpotImage(key,"a"),undefined);
  }
  assert.equal(scenes.size,5);
  console.log("PASS Five distinct simultaneous puzzles, hidden targets, tap validation and exact reveals");
  const result=game.result("p2");
  assert.equal(result.winnerSeat,"p1");
  assert.equal(result.reason,"completed");
  assert.equal(result.p1.totalScore,2500);
  for (const totalScore of [-22500,-25,0,100,2500]) for (const totalResponseMs of [0,225000]) {
    assert.equal(playerPoints("spot-the-difference",spotRank({...result.p1,totalScore,totalResponseMs})),totalScore);
  }
  assert.ok(spotRank({...result.p2,totalResponseMs:225000})>spotRank({...result.p1,totalScore:2475,totalResponseMs:0}));
  assert.ok(spotRank({...result.p2,totalResponseMs:225000,totalScore:-22500})>0);
  console.log("PASS Score outranks time, faster completion breaks ties, final reveal protects outcomes");
  const timeout=new SpotGame("timer",names);
  for(let round=0;round<5;round++){
    now+=10000; timeout.advance();
    const {roundId,matchId}=timeout.state("p1");
    const p={roundId,matchId,x:0,y:0,tapId:"miss"};
    for(const seat of ["p1","p2"] as const) assert.equal(timeout.tap(seat,p),undefined);
    now+=45000;
    assert.ok(timeout.tap("p1",{...p,tapId:"late"}));
    timeout.advance();
    now+=5000; timeout.advance();
  }
  assert.equal(timeout.result("p1").winnerSeat,null);
  assert.equal(timeout.result("p1").p1.totalScore,-125);
  timeout.dispose();
  console.log("PASS Delayed load, missed taps, deadline rejection and exact draw");
  const events:string[]=[];
  const socket=(userId:string)=>({connected:true,data:{userId},emit:(event:string)=>events.push(event)}) as unknown as MatchmakingSocket;
  const first=socket("a"),second=socket("b"),next=socket("a");
  const results:SpotMatchCompletion[]=[];
  const matchId="live";
  runtime.startSession({matchId,p1:{userId:"a",username:"a",socket:first},p2:{userId:"b",username:"b",socket:second},onComplete:r=>{results.push(r)}});
  runtime.rebindSocket(matchId,"a",next);
  runtime.handleForfeit(first,{matchId});
  assert.equal(results.length,0);
  runtime.handleForfeit(next,{matchId});
  runtime.forfeitByDisconnect(matchId,"b");
  assert.equal(results.length,1);
  assert.equal(results[0]!.scoreP1,0);
  assert.equal(results[0]!.winnerSeat,"p2");
  events.length=0;
  runtime.handleSync(socket("outsider"),{matchId});
  assert.equal(events.length,0);
  runtime.handleSync(second,{matchId});
  assert.deepEqual(events,["spot:ended"]);
  now+=61000;
  assert.equal(runtime.hasCompletedReport(matchId,"a"),false);
  console.log("PASS Rebinding rejects superseded sockets, one completion and participant-only report expiry");
} finally {
  game.dispose();
  runtime.close();
  Date.now=clock;
}
