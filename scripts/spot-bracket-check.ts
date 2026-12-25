import { tournamentTestDatabase } from './tournament-test-database'
import { createMatch, resolveSpotMatch } from '../packages/server/src/matchmaking/matches'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'
import { readPlayerInstance } from '../packages/server/src/competitions/playerReadModel'
import type { MatchResolvedPayload } from '@derasarium/shared'
import { createPrivateTournament } from '../packages/server/src/competitions/privateTournamentService'
import { fixtureSession } from './security-test-session'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import { io as connect, type Socket } from 'socket.io-client'
import { type SpotStatePayload, type SpotEndedPayload } from '@derasarium/shared'
import { pool } from '../packages/server/src/db/client'
import { attachMatchmaking } from '../packages/server/src/matchmaking'
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence'
import { COIN_TOURNAMENT_ENTRY_COINS } from '../packages/server/src/competitions/tournamentRules'

async function until(check: () => boolean | Promise<boolean>) {
  const stop = Date.now() + 35000
  while (!await check()) {
    if (Date.now() > stop) throw Error('Spot tournament transition timed out')
    await delay(100)
  }
}

async function run() {
  const cleanup = await tournamentTestDatabase()
  const server = createServer()
  const players: Socket[] = []
  const states = new Map<Socket, SpotStatePayload>()
  const results: SpotEndedPayload[] = []
  let io: ReturnType<typeof attachMatchmaking> | undefined
  try {
    await ensureCoinTournamentCatalog()
    process.env.ENABLE_COIN_TOURNAMENTS = 'true'
    const products = await pool.query("SELECT template_id FROM competition_products WHERE game_id='spot-the-difference' AND provenance='COINS' AND product='STANDARD' AND (terms->>'capacity')::int=4")
    assert.ok(products.rows.length)
    io = attachMatchmaking(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    let instanceId = ''
    for (let i=0; i<4; i++) {
      const id = 'spot_bracket_' + i
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)", [id])
      await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'live_tournament_fixture')", [randomUUID(),id,COIN_TOURNAMENT_ENTRY_COINS + 50])
      const s = connect('http://127.0.0.1:' + address.port, { transports:['websocket'], auth:{token:await fixtureSession(id)}, reconnection:false })
      players.push(s)
      s.on('authority:probe', ack => ack())
      s.on('spot:state', state => states.set(s, state))
      s.on('spot:ended', result => results.push(result))
      let joined = false
      s.once('competition:joined', p => { instanceId=p.instanceId; joined=true })
      s.emit('competition:join', {templateId:products.rows[0].template_id})
      await until(() => joined)
    }
    await until(() => states.size===4)
    function resign(s:Socket) {
      s.emit('spot:forfeit',{matchId:states.get(s)!.matchId})
    }
    async function playBracket() {
      const initial = [...states.values()]
      assert.ok(initial.every(s=>s.phase==='loading' && !s.solutions.length && s.roundIndex===0))
      const semis = new Map([...states].map(([s,state])=>[state.roundId,s]))
      assert.equal(semis.size,2)
      for (const [s,{matchId,roundId}] of states) s.emit('spot:ready',{matchId,roundId})
      await until(()=>[...states.values()].every(s=>s.phase==='playing'))
      assert.ok([...states.values()].every(s=>s.remainingMs<=45000 && s.remainingMs>44000))
      console.log('PASS Both semifinals use the official clock with hidden answers')
      for (const [s,{matchId,roundId}] of states) s.emit('spot:tap',{matchId,roundId,tapId:'miss',x:0,y:0})
      await until(()=>[...states.values()].every(s=>s.yourScore===-25))
      semis.forEach(resign)
      const finalists=()=>players.filter(s=>!semis.has(states.get(s)!.roundId))
      await until(()=>results.length===4 && finalists().length===2)
      assert.equal(states.get(finalists()[0]!)!.imageA,states.get(finalists()[1]!)!.imageA)
      resign(finalists()[0]!)
    }
    await playBracket()
    await until(async()=> (await pool.query("SELECT state FROM competition_tournaments WHERE instance_id=$1",[instanceId])).rows[0].state==='SETTLED')
    assert.equal(results.length,6)
    assert.equal((await pool.query("SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1 AND outcome='SETTLED'",[instanceId])).rowCount,1)
    console.log('PASS Two finalists advance and the bracket settles once')

    const semiId=results[0]!.matchId
    const history=(await pool.query('SELECT score_p1,score_p2 FROM matches_history WHERE id=$1',[semiId])).rows[0]
    assert.deepEqual(history,{score_p1:-25,score_p2:-25})
    const participant=(await pool.query('SELECT user_id,score FROM competition_participants WHERE instance_id=$1 AND rank=3 LIMIT 1',[instanceId])).rows[0]
    assert.equal(participant.score,-25)
    const view=await readPlayerInstance(instanceId,participant.user_id)
    assert.equal(view?.tournament?.yourScore,-25)
    assert.equal(view?.tournament?.opponentScore,-25)
    console.log('PASS Tournament player view, participant and history preserve signed points')
    states.clear()
    results.length = 0
    const {tournament} = await createPrivateTournament('spot_bracket_0', {
      gameId:'spot-the-difference', participantCapacity:4, entryFeeCoins:50, title:'Spot test'
    })
    for (const s of players) {
      let joined = false
      s.once('competition:joined', receipt => { joined = receipt.instanceId===tournament.instanceId })
      s.emit('competition:join', {templateId:tournament.templateId, inviteCode:tournament.inviteCode})
      await until(()=>joined)
    }
    await until(()=>states.size===4)
    await playBracket()
    await until(async()=> (await pool.query("SELECT state FROM competition_tournaments WHERE instance_id=$1",[tournament.instanceId])).rows[0].state==='SETTLED')
    assert.equal(results.length,6)
    const finalReport = results.at(-1)!
    const recipient = players.find(s=>states.get(s)!.matchId===finalReport.matchId)!
    recipient.emit('spot:sync',{matchId:finalReport.matchId})
    await until(()=>results.length===7)
    assert.equal(results.at(-1)!.finalState.yourSeat,states.get(recipient)!.yourSeat)
    assert.equal(results.at(-1)!.finalState.roundId,finalReport.finalState.roundId)
    console.log('PASS Private final report retrievable after settlement')

    console.log('PASS Private invite bracket uses Spot through the final and settles')
    const receipts: MatchResolvedPayload[]=[]
    function entry(userId:string) {
      const socket={id:randomUUID(),connected:true,data:{userId,username:userId,isGuest:false,readyAck:true},
        emit(event:string,payload:MatchResolvedPayload){if(event==='matchResolved') receipts.push(payload);return true},
        get volatile(){return this},
      } as unknown as MatchmakingSocket
      return {socket,userId,username:userId,currency:'COINS' as const,stake:0}
    }
    for(const reason of ['completed','disconnect','forfeit'] as const){
      const a=entry('spot_bracket_0'), b=entry('spot_bracket_1')
      const id=await createMatch('spot-the-difference',a,b,123,undefined,'Friend',{allowRematch:reason==='disconnect'})
      assert.ok(id)
      receipts.length=0
      await resolveSpotMatch(id,{reason,winnerSeat:'p2',scoreP1:100,scoreP2:100,rankP1:225901004,rankP2:225901005})
      const row=(await pool.query('SELECT status,winner_id,score_p1,score_p2 FROM matches_history WHERE id=$1',[id])).rows[0]
      assert.equal(row.winner_id,b.userId)
      assert.equal(row.status,reason==='completed'?'COMPLETED':reason==='disconnect'?'DISCONNECTED':'FORFEITED')
      assert.equal(row.score_p1,reason==='completed'?100:0)
      assert.equal(row.score_p2,100)
      assert.equal(receipts.length,2)
      const won=receipts.find(r=>r.outcome==='win')!
      assert.equal(won.you.score,100)
      assert.equal(won.opponent.status,reason==='completed'?'completed':'forfeited')
      assert.equal(won.canRematch,false)
    }
    console.log('PASS Casual tie-break, history, forfeit status and disconnect rematch exclusion')
  } finally {
    players.forEach(s=>s.disconnect())
    if(io) await new Promise<void>(resolve=>io!.close(()=>resolve()))
    await cleanup()
  }
}

run().catch(e=>{console.error('FAIL Spot bracket',e);process.exitCode=1})
