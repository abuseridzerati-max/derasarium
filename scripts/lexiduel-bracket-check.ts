import { tournamentTestDatabase } from './tournament-test-database'
import { createPrivateTournament } from '../packages/server/src/competitions/privateTournamentService'
import { fixtureSession } from './security-test-session'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import { io as connect, type Socket } from 'socket.io-client'
import { LEXIDUEL_PROTOCOL, type LexiDuelStatePayload, type LexiDuelEndedPayload } from '@derasarium/shared'
import { pool } from '../packages/server/src/db/client'
import { attachMatchmaking } from '../packages/server/src/matchmaking'
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence'
import { COIN_TOURNAMENT_ENTRY_COINS } from '../packages/server/src/competitions/tournamentRules'
import { getLexiDuelWordPack } from '../packages/server/src/lexiduel/dictionary'

async function until(check: () => boolean | Promise<boolean>) {
  const stop = Date.now() + 35000
  while (!await check()) {
    if (Date.now() > stop) throw Error('LexiDuel tournament transition timed out')
    await delay(100)
  }
}

async function run() {
  const cleanup = await tournamentTestDatabase()
  const server = createServer()
  const players: Socket[] = []
  const states = new Map<Socket, LexiDuelStatePayload>()
  const results: LexiDuelEndedPayload[] = []
  let io: ReturnType<typeof attachMatchmaking> | undefined
  try {
    await ensureCoinTournamentCatalog()
    process.env.ENABLE_COIN_TOURNAMENTS = 'true'
    const products = await pool.query("SELECT template_id FROM competition_products WHERE game_id='lexiduel' AND provenance='COINS' AND product='STANDARD' AND (terms->>'capacity')::int=4")
    assert.ok(products.rows.length)
    io = attachMatchmaking(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    let instanceId = ''
    for (let i=0; i<4; i++) {
      const id = 'lexi_bracket_' + i
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)", [id])
      await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'live_tournament_fixture')", [randomUUID(),id,COIN_TOURNAMENT_ENTRY_COINS + 50])
      const s = connect('http://127.0.0.1:' + address.port, { transports:['websocket'], auth:{token:await fixtureSession(id), lexiVersion:LEXIDUEL_PROTOCOL}, reconnection:false })
      players.push(s)
      s.on('authority:probe', ack => ack())
      s.on('lexiduel:state', state => states.set(s, state))
      s.on('lexiduel:ended', result => results.push(result))
      let joined = false
      s.once('competition:joined', p => { instanceId=p.instanceId; joined=true })
      s.emit('competition:join', {templateId:products.rows[0].template_id})
      await until(() => joined)
    }
    await until(() => states.size===4)
    const initial = [...states.values()]
    assert.ok(initial.every(s=>s.durationMs===180000 && s.wordLength===5 && s.maxGuesses===6 &&
      s.startsAtMs-s.serverTimeMs===3000 && !('solutionWord' in s)))
    assert.equal(new Set(initial.map(s=>s.roundId)).size,2)
    console.log('PASS Two simultaneous Classic semifinals, synchronized private starts')
    const originalSeats = new Map(states)
    const pair = players.filter(s=>states.get(s)!.roundId===initial[0]!.roundId)
    const other = players.find(s=>!pair.includes(s))!
    function resign(s:Socket) {
      const {matchId,roundId} = states.get(s)!
      s.emit('lexiduel:forfeit',{matchId,roundId})
    }
    resign(other)
    const pack = getLexiDuelWordPack()
    const misses = [...pack.allowedSet].filter(w=>!pack.targets.includes(w)).slice(0,6)
    await delay(3100)
    for (const s of pair) {
      const {matchId,roundId} = states.get(s)!
      misses.forEach((guess,guessIndex)=>s.emit('lexiduel:guess',{matchId,roundId,guessIndex,guess,submissionId:randomUUID()}))
    }
    await until(()=>results.length===4 && pair.every(s=>states.get(s)!.roundId!==initial[0]!.roundId))
    const draw = results.find(r=>!r.winnerSeat)!
    assert.equal(draw.p1.guessesUsed,6)
    assert.equal(draw.p2.guessesUsed,6)
    pair[0]!.emit('lexiduel:sync', {matchId:draw.matchId})
    await until(()=>results.length===5)
    const recovered = results.pop()!
    assert.equal(recovered.finalState.roundId,draw.finalState.roundId)
    assert.equal(recovered.finalState.yourSeat,originalSeats.get(pair[0]!)!.yourSeat)
    assert.equal(recovered.solutionWord,draw.solutionWord)
    assert.notEqual(states.get(pair[0]!)!.roundId,recovered.finalState.roundId)
    console.log('PASS Prior report retrievable without disturbing the active replay')
    resign(pair[0]!)
    await until(()=>results.length===6)
    const replay = results.at(-1)!
    assert.notEqual(draw.solutionWord,replay.solutionWord)
    console.log('PASS Identical missed guesses produce a fresh-word replay')
    await until(()=>[...states.values()].filter(s=>!s.ended).length===2)
    const finalists = players.filter(s=>!states.get(s)!.ended)
    assert.equal(states.get(finalists[0]!)!.roundId,states.get(finalists[1]!)!.roundId)
    resign(finalists[0]!)
    await until(async()=> (await pool.query("SELECT state FROM competition_tournaments WHERE instance_id=$1",[instanceId])).rows[0].state==='SETTLED')
    assert.equal(results.length,8)
    assert.equal((await pool.query("SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1 AND outcome='SETTLED'",[instanceId])).rowCount,1)
    console.log('PASS Two finalists advance and the bracket settles once')
    const zeroGuessFinal = await pool.query(`SELECT h.score_p1,h.score_p2,d.kind,d.winner_user_id,
        (SELECT max(v.score) FROM competition_authority_sessions s
         JOIN competition_authority_results v ON v.session_id=s.id WHERE s.run_id=r.id) AS best
      FROM competition_tournaments t JOIN competition_authority_runs r ON r.id=t.final_run_id
      JOIN competition_authority_decisions d ON d.run_id=r.id
      JOIN matches_history h ON h.id=r.match_id
      WHERE t.instance_id=$1 AND d.winner_user_id=t.winner_user_id`,[instanceId])
    assert.equal(zeroGuessFinal.rowCount,1)
    const final = zeroGuessFinal.rows[0]
    assert.equal(final.kind,'FORFEIT')
    assert.deepEqual([final.score_p1,final.score_p2,final.best],[0,0,0])
    console.log('PASS A zero-guess forfeit advances the winner without a synthetic point in history or best scores')

    states.clear()
    results.length = 0
    const {tournament} = await createPrivateTournament('lexi_bracket_0', {
      gameId:'lexiduel', participantCapacity:4, entryFeeCoins:50, title:'Classic test'
    })
    for (const s of players) {
      let joined = false
      s.once('competition:joined', receipt => { joined = receipt.instanceId===tournament.instanceId })
      s.emit('competition:join', {templateId:tournament.templateId, inviteCode:tournament.inviteCode})
      await until(()=>joined)
    }
    await until(()=>states.size===4)
    assert.ok([...states.values()].every(s=>s.maxGuesses===6 && s.durationMs===180000 && s.startsAtMs-s.serverTimeMs===3000))
    const semis = new Map([...states].map(([s,state])=>[state.roundId,s]))
    assert.equal(semis.size,2)
    semis.forEach(resign)
    await until(()=>results.length===4 && [...states.values()].filter(s=>!s.ended).length===2)
    resign(players.find(s=>!states.get(s)!.ended)!)
    await until(async()=> (await pool.query("SELECT state FROM competition_tournaments WHERE instance_id=$1",[tournament.instanceId])).rows[0].state==='SETTLED')
    assert.equal(results.length,6)
    const finalReport = results.at(-1)!
    const recipient = players.find(s=>states.get(s)!.matchId===finalReport.matchId)!
    recipient.emit('lexiduel:sync',{matchId:finalReport.matchId})
    await until(()=>results.length===7)
    assert.equal(results.at(-1)!.finalState.yourSeat,states.get(recipient)!.yourSeat)
    assert.equal(results.at(-1)!.solutionWord,finalReport.solutionWord)
    console.log('PASS Private final report retrievable after settlement')
    console.log('PASS Private invite bracket uses Classic through the final and settles')
  } finally {
    players.forEach(s=>s.disconnect())
    if(io) await new Promise<void>(resolve=>io!.close(()=>resolve()))
    await cleanup()
  }
}

run().catch(e=>{console.error('FAIL LexiDuel bracket',e);process.exitCode=1})
