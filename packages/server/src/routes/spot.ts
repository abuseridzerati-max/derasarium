import { randomUUID } from "node:crypto";
import { Router } from "express";
import { SpotGame, readSpotImage } from "../spot/engine";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";

export const spotRouter = Router();
const sessions = new Map<string,{game:SpotGame; touched:number}>();
function sweep() {
  const cutoff = Date.now() - 10*60_000;
  for (const [id,s] of sessions) {
    if (s.touched > cutoff) continue;
    s.game.dispose();
    sessions.delete(id);
  }
}
setInterval(sweep,60_000).unref();

spotRouter.get("/art/:id/:side",(req,res)=>{
  const bytes = readSpotImage(req.params.id,req.params.side);
  if (!bytes) { res.sendStatus(404); return; }
  res.set({"Cross-Origin-Resource-Policy":"cross-origin","Cache-Control":"private, max-age=300"}).type("png").send(bytes);
});

spotRouter.use("/practice",createRateLimiterMiddleware({
  windowMs:60_000,maxRequests:300,message:"Please wait before trying again.",
}));
spotRouter.post("/practice/start",createRateLimiterMiddleware({
  windowMs:60_000,maxRequests:12,message:"Please wait before starting another puzzle.",
}),(req,res)=>{
  sweep();
  if (sessions.size>=160) {
    const oldest = sessions.keys().next().value!;
    sessions.get(oldest)!.game.dispose();
    sessions.delete(oldest);
  }
  const id=randomUUID();
  const game=new SpotGame(id,{p1:"You",p2:"Practice"},true);
  sessions.set(id,{game,touched:Date.now()});
  res.set("Cache-Control","no-store").json({state:game.state("p1")});
});

spotRouter.post("/practice/:action",(req,res)=>{
  const {action}=req.params;
  const id=req.body?.matchId;
  const session=sessions.get(id);
  if (!session || !["tap","ready","sync"].includes(action)) {
    res.status(404).json({error:"Practice expired. Start another game."});
    return;
  }
  const {game}=session;
  sessions.delete(id);
  sessions.set(id,{game,touched:Date.now()});
  game.advance();
  if (action==="ready") game.ready("p1",req.body.roundId);
  const error=action==="tap" ? game.tap("p1",req.body) : undefined;
  const ended=game.ended ? game.result("p1") : undefined;
  if (ended) game.dispose();
  res.set("Cache-Control","no-store").json({state:game.state("p1"),ended,error});
});
