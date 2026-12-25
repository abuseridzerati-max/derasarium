import { CONNECT_4_AUTHORITY_VERSION } from '@derasarium/shared'
// Real HTTP/Socket.IO auth boundary with an in-memory account lookup. No SQL,
// competition entry, wallet action, hosted credential, or database connection.
import { createServer } from 'node:http'
import express from 'express'
import cookieParser from 'cookie-parser'
import { Server } from 'socket.io'
import { io as connect } from 'socket.io-client'
import jwt from 'jsonwebtoken'

let passes=0,failures=0
function check(label:string,condition:unknown){console.log(`${condition?'PASS':'FAIL'} ${label}`);condition?passes++:failures++}
async function main(){
  process.env.APP_ENV='test';process.env.NODE_ENV='test'
  process.env.DATABASE_URL='postgresql://unused@127.0.0.1:1/derasarium_socket_session_test'
  process.env.JWT_SECRET='socket-session-test-only-secret'
  const tokens=await import('../packages/server/src/auth/jwt')
  const {db,pool}=await import('../packages/server/src/db/client')
  const {socketAuthMiddleware}=await import('../packages/server/src/matchmaking/socketAuth')
  const {authRouter}=await import('../packages/server/src/routes/auth')
  let accountStatus='active'
  const originalFind=db.query.users.findFirst
  const originalQuery=pool.query
  pool.query=(async()=>({rows:[],rowCount:0})) as typeof originalQuery
  db.query.users.findFirst=(async()=>({id:'socket_fixture',username:'Socket Fixture',passwordHash:'socket-fixture-only',status:accountStatus,isEmailVerified:true})) as typeof originalFind
  const app=express();app.use(cookieParser());app.use(express.json());app.use('/api/auth',authRouter)
  const http=createServer(app),io=new Server(http)
  io.use(socketAuthMiddleware)
  io.on('connection',socket=>socket.emit('fixture:identity',{userId:socket.data.userId,isGuest:socket.data.isGuest}))
  await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve))
  const address=http.address() as {port:number};const url=`http://127.0.0.1:${address.port}`
  async function identity(auth:Record<string,unknown>,transport:'polling'|'websocket',cookie?:string){
    const s=connect(url,{auth,transports:[transport],reconnection:false,autoConnect:false,extraHeaders:cookie?{Cookie:cookie}:undefined})
    return new Promise<any>((resolve,reject)=>{
      const timeout=setTimeout(()=>{s.disconnect();reject(Error('Socket fixture timed out'))},4000)
      const done=(result:unknown)=>{clearTimeout(timeout);s.disconnect();resolve(result)}
      s.on('fixture:identity',done);s.on('connect_error',error=>done({error:error.message}));s.connect()
    })
  }
  try{
    const cookie=`${tokens.SESSION_COOKIE_NAME}=${tokens.signSessionToken({sub:'socket_fixture'},'socket-fixture-only')}`
    const anonymous=await fetch(`${url}/api/auth/socket-ticket`,{method:'POST'})
    check('anonymous HTTP cannot obtain socket proof',anonymous.status===401)
    const response=await fetch(`${url}/api/auth/socket-ticket`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({userId:'attacker'})})
    const {token}=await response.json() as {token:string}
    check('signed-in HTTP obtains a non-cacheable socket proof',response.status===200&&response.headers.get('cache-control')==='no-store')
    check('ticket identity comes only from the verified cookie',tokens.verifySocketTicket(token)?.sub==='socket_fixture')
    const decoded=jwt.decode(token) as jwt.JwtPayload
    check('ticket lifetime is limited to sixty seconds',(decoded.exp??0)-(decoded.iat??0)===60)
    check('socket proof cannot authenticate HTTP sessions',tokens.verifySessionToken(token)===null)
    check('ordinary session JWT cannot be used as a socket ticket',tokens.verifySocketTicket(tokens.signSessionToken({sub:'socket_fixture'}))===null)
    check('malformed and missing tickets are rejected',[null,undefined,123,'invalid',''].every(value=>tokens.verifySocketTicket(value)===null))
    const forged=jwt.sign({sub:'socket_fixture',purpose:'socket'},'different-secret',{issuer:'derasarium:test',audience:'derasarium:test:socket',expiresIn:60})
    check('forged socket ticket is rejected',tokens.verifySocketTicket(forged)===null)
    const expired=jwt.sign({sub:'socket_fixture',purpose:'socket'},process.env.JWT_SECRET,{issuer:'derasarium:test',audience:'derasarium:test:socket',expiresIn:-1})
    check('expired socket ticket is rejected',tokens.verifySocketTicket(expired)===null)
    process.env.APP_ENV='staging'
    check('socket tickets cannot cross deployment environments',tokens.verifySocketTicket(token)===null)
    process.env.APP_ENV='test'
    for(const transport of ['polling','websocket'] as const){
      const result=await identity({socketTicket:token},transport)
      check(`${transport} authenticates HTTP account without a socket cookie`,result.userId==='socket_fixture'&&result.isGuest===false)
      const invalid=await identity({socketTicket:'invalid'},transport,cookie)
      check(`${transport} rejects invalid explicit proof without downgrading to guest`,invalid.error==='unauthorized')
    }
    const existing=await identity({},'polling',cookie)
    check('existing cookie-only socket authentication is preserved',existing.userId==='socket_fixture'&&existing.isGuest===false)
    const guest=await identity({},'websocket')
    check('ordinary unauthenticated guest play is preserved',guest.userId.startsWith('guest_')&&guest.isGuest===true)
    accountStatus='banned'
    const bannedHttp=await fetch(`${url}/api/auth/socket-ticket`,{method:'POST',headers:{Cookie:cookie}})
    check('banned account cannot obtain a socket ticket',bannedHttp.status===403)
    const bannedSocket=await identity({socketTicket:token},'websocket')
    check('account status is rechecked when the ticket is used',bannedSocket.error==='account_suspended')

    // -------------------------------------------------------------------------
    // End-to-End Tournament Join -> Start -> Playable Match Handoff Regression
    // -------------------------------------------------------------------------
    accountStatus='active'
    const { AuthorityRuntime } = await import('../packages/server/src/competitions/authorityRuntime')
    const { GEL_KNOCKOUT_CONFIG_GAMES } = await import('../packages/server/src/competitions/tournamentPersistence')
    const { registerPresence, unregisterPresence } = await import('../packages/server/src/matchmaking/presence')
    const { getServerGamePlugin } = await import('../packages/server/src/games/registry')
    const { getCertifiedGameIds } = await import('@derasarium/shared')

    check(
      'GEL knockout config catalog stays scoped to migration 0013 CHECK-constrained games so pumpTournaments never crashes',
      GEL_KNOCKOUT_CONFIG_GAMES.length === 2 &&
        GEL_KNOCKOUT_CONFIG_GAMES.includes('space-blaster') &&
        GEL_KNOCKOUT_CONFIG_GAMES.includes('cyber-hopper') &&
        getCertifiedGameIds().length >= 10,
    )

    // In-memory AuthorityStore simulating a 2-player tournament bracket handoff
    const epochs = new Map<string, number>()
    const readySessions = new Set<string>()
    let startedRun = false
    let bracketState: 'READY' | 'ACTIVE' = 'READY'
    const instanceId = 'inst_e2e_handoff_1'
    const bracketMatchId = 'bracket_e2e_handoff_1'
    pool.query = (async (sqlText: unknown) => {
      const q = String(sqlText)
      if (q.includes("FROM competition_tournaments WHERE state='PLAYING'")) {
        return { rows: [{ instance_id: instanceId }], rowCount: 1 }
      }
      if (q.includes('FROM competition_bracket_matches') && bracketState === 'READY') {
        return { rows: [{ id: bracketMatchId, instance_id: instanceId }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    }) as typeof originalQuery

    const inMemoryStore = {
      accounting: undefined,
      async create(instId: string, _capTicks: number, seed = 127, bMatchId?: string) {
        bracketState = 'ACTIVE'
        const plugin = getServerGamePlugin('prism-drop')!
        return {
          id: `run_${instId}`,
          instanceId: instId,
          matchId: `match_${instId}`,
          gameId: 'prism-drop',
          version: plugin.authorityVersion,
          seed,
          bracketMatchId: bMatchId,
          readyMs: 30_000,
          sessions: [
            { sessionId: `sess_p1_${instId}`, userId: 'tourney_p1' },
            { sessionId: `sess_p2_${instId}`, userId: 'tourney_p2' },
          ],
        }
      },
      async bind(_id: string, sessionId: string) {
        const next = (epochs.get(sessionId) ?? 0) + 1
        epochs.set(sessionId, next)
        return next
      },
      async renew(ids: string[]) {
        return new Set(ids)
      },
      async ready(_id: string, sessionId: string) {
        readySessions.add(sessionId)
      },
      async start() {
        startedRun = true
        const startAt = Date.now() + 120
        return { startAt, deadline: startAt + 60_000 }
      },
      async result() {},
      async decide(id: string, reason: string) {
        return { instanceId: id, status: 'VOIDED', reason, winnerUserId: null }
      },
      async recover() {},
      async resumeOutcome() {
        return null
      },
      async close() {},
    }

    const runtime = new AuthorityRuntime(inMemoryStore as any, { countdownMs: 120, capTicks: 1200 })
    const handoffHttp = createServer()
    const handoffIo = new Server(handoffHttp)
    const handoffClients: ReturnType<typeof connect>[] = []

    handoffIo.on('connection', (socket) => {
      const userId = String(socket.handshake.auth.userId)
      const kind = String(socket.handshake.auth.kind ?? 'competition')
      socket.data.userId = userId
      socket.data.username = userId
      socket.data.isGuest = false
      registerPresence(socket as any)
      runtime.register(socket as any)
      if (kind === 'competition') {
        runtime.registerCompetitionSocket(userId, instanceId, socket as any)
      }
      socket.on('disconnect', () => unregisterPresence(socket as any))
    })

    await new Promise<void>((resolve) => handoffHttp.listen(0, '127.0.0.1', resolve))
    const handoffPort = (handoffHttp.address() as { port: number }).port
    const handoffUrl = `http://127.0.0.1:${handoffPort}`

    try {
      const openClient = (userId: string, kind: 'competition' | 'invite') => {
        const client = connect(handoffUrl, {
          transports: ['websocket'],
          auth: { userId, kind },
          reconnection: false,
        })
        handoffClients.push(client)
        return new Promise<ReturnType<typeof connect>>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error(`Timeout connecting ${userId}/${kind}`)), 4000)
          client.once('connect', () => { clearTimeout(t); resolve(client) })
          client.once('connect_error', (err) => { clearTimeout(t); reject(err) })
        })
      }

      const p1Comp = await openClient('tourney_p1', 'competition')
      // Simulate InviteProvider connecting AFTER AuthorityCompetition and overwriting presence.ts!
      const p1Invite = await openClient('tourney_p1', 'invite')
      const p2Comp = await openClient('tourney_p2', 'competition')

      let inviteLeakedSessions = 0
      p1Invite.on('authority:session', () => { inviteLeakedSessions++ })

      const sessions = new Map<string, any>()
      const activeFrames = new Map<string, any>()
      const wirePlayer = (userId: string, sock: ReturnType<typeof connect>) => {
        let seq = 0
        sock.on('authority:probe', (ack: () => void) => ack())
        sock.on('authority:session', (binding: any) => {
          sessions.set(userId, binding)
          sock.emit('authority:ready', binding)
        })
        sock.on('authority:snapshot', (snap: any) => {
          const b = sessions.get(userId)
          if (!b || snap.sessionId !== b.sessionId || snap.epoch !== b.epoch) return
          if (snap.state === 'ACTIVE' && snap.startAt !== null && snap.serverTime >= snap.startAt && snap.tickCount > 0) {
            activeFrames.set(userId, snap)
            if (seq === 0) {
              sock.emit('authority:controls', {
                ...b,
                seq: ++seq,
                snapshot: snap.seq,
                moveLeft: false,
                moveRight: true,
                softDrop: false,
                hardDrop: false,
                rotateCw: true,
                rotateCcw: false,
                holdPiece: false,
              })
            }
          }
        })
      }

      wirePlayer('tourney_p1', p1Comp)
      wirePlayer('tourney_p2', p2Comp)

      // Launch tournament bracket match via startReadyBracketMatches (exact path invoked on 2nd player join)
      await runtime.startReadyBracketMatches(instanceId)

      const waitUntil = async (fn: () => boolean, timeoutMs = 12_000) => {
        const deadline = Date.now() + timeoutMs
        while (!fn()) {
          if (Date.now() > deadline) return false
          await new Promise((r) => setTimeout(r, 25))
        }
        return true
      }

      const reachedPlay = await waitUntil(
        () => activeFrames.has('tourney_p1') && activeFrames.has('tourney_p2'),
        12_000,
      )

      check('Presence-only InviteProvider socket never steals authority:session', inviteLeakedSessions === 0)
      check(
        'Both joined tournament players receive valid authority:session bindings',
        Boolean(sessions.get('tourney_p1')?.matchId) &&
          sessions.get('tourney_p1')?.matchId === sessions.get('tourney_p2')?.matchId &&
          sessions.get('tourney_p1')?.gameId === 'prism-drop',
      )
      check(
        'Tournament transitions past STARTING into ACTIVE playable state for both players',
        startedRun &&
          readySessions.size === 2 &&
          reachedPlay &&
          (activeFrames.get('tourney_p1')?.tickCount ?? 0) > 0 &&
          (activeFrames.get('tourney_p2')?.tickCount ?? 0) > 0,
      )

      // Simulate brief reconnect mid-match via authority:resume
      const prevEpoch = sessions.get('tourney_p1')?.epoch ?? 0
      p1Comp.disconnect()
      const p1Resumed = await openClient('tourney_p1', 'competition')
      let resumedSession: any = null
      let resumedActiveSnap: any = null
      p1Resumed.on('authority:probe', (ack: () => void) => ack())
      p1Resumed.on('authority:session', (binding: any) => {
        resumedSession = binding
      })
      p1Resumed.on('authority:snapshot', (snap: any) => {
        if (resumedSession && snap.sessionId === resumedSession.sessionId && snap.epoch === resumedSession.epoch && snap.state === 'ACTIVE') {
          resumedActiveSnap = snap
        }
      })
      // The scheduler can launch the next round while the prior run still
      // awaits post-decision work. Reproduce insertion order during overlap.
      const live = [...runtime.runs.values()].find(r => r.instanceId === instanceId)!
      const own = live.players.find(player => player.userId === 'tourney_p2')!
      const entries = [...runtime.runs.entries()]
      runtime.runs.clear()
      runtime.runs.set('previous-round', { ...live, stopped: true, matchId: 'previous-round' })
      for (const [key, run] of entries) runtime.runs.set(key, run)
      let authenticated = false
      try {
        authenticated = runtime.authenticate(own.socket!, own.binding!).r === live
      } catch {}
      check('Final binding selects the correct match while a semifinal is finalizing', authenticated)
      p1Resumed.emit('authority:resume', { instanceId })
      const resumedOk = await waitUntil(() => Boolean(resumedSession && resumedActiveSnap), 4_000)
      runtime.runs.delete('previous-round')
      check(
        'Reconnecting player resumes active tournament match with incremented epoch and live snapshots',
        resumedOk && resumedSession?.epoch === prevEpoch + 1 && resumedActiveSnap?.state === 'ACTIVE',
      )
    } finally {
      runtime.close()
      handoffClients.forEach((c) => c.disconnect())
      await new Promise<void>((resolve) => handoffIo.close(() => resolve()))
    }

    // -------------------------------------------------------------------------
    // End-to-End Turn-Based Board Game Tournament -> Live 1v1 Human PvP Check
    // -------------------------------------------------------------------------
    const { isTurnBasedPvpGame, TURN_BASED_PVP_GAME_IDS } = await import('@derasarium/shared')
    const { turnBasedPvpRuntime } = await import('../packages/server/src/matchmaking/turnBasedPvp')

    check(
      'TURN_BASED_PVP_GAME_IDS identifies exactly blitz-chess, connect-4, and checkers (excluding arcade games)',
      TURN_BASED_PVP_GAME_IDS.length === 3 &&
        isTurnBasedPvpGame('blitz-chess') &&
        isTurnBasedPvpGame('connect-4') &&
        isTurnBasedPvpGame('checkers') &&
        !isTurnBasedPvpGame('space-blaster') &&
        !isTurnBasedPvpGame('penalty-clash'),
    )

    const c4InstanceId = 'inst_c4_pvp_tourney_1'
    const c4BracketId = 'bracket_c4_pvp_tourney_1'
    let c4BracketState: 'READY' | 'ACTIVE' = 'READY'
    const c4Results = new Map<string, { userId: string; score: number; reason: string }>()
    let c4SettledWinner: string | null = null
    let c4ActivatedDirectly = false

    pool.query = (async (sqlText: unknown) => {
      const q = String(sqlText)
      if (q.includes("FROM competition_tournaments WHERE state='PLAYING'")) {
        return { rows: [{ instance_id: c4InstanceId }], rowCount: 1 }
      }
      if (q.includes('FROM competition_bracket_matches') && c4BracketState === 'READY') {
        return { rows: [{ id: c4BracketId, instance_id: c4InstanceId }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    }) as typeof originalQuery

    const c4Store = {
      accounting: undefined,
      async create(instId: string, _capTicks: number, seed = 42, bMatchId?: string) {
        c4BracketState = 'ACTIVE'
        const plugin = getServerGamePlugin('connect-4')!
        return {
          id: `run_${instId}`,
          instanceId: instId,
          matchId: `match_${instId}`,
          gameId: 'connect-4',
          version: plugin.authorityVersion,
          seed,
          bracketMatchId: bMatchId,
          readyMs: 30_000,
          sessions: [
            { sessionId: `sess_p1_${instId}`, userId: 'c4_p1' },
            { sessionId: `sess_p2_${instId}`, userId: 'c4_p2' },
          ],
        }
      },
      async activateDirectRun() {
        c4ActivatedDirectly = true
        const startAt = Date.now()
        return { startAt, deadline: startAt + 180_000 }
      },
      async bind() { return 1 },
      async renew(ids: string[]) { return new Set(ids) },
      async ready() {},
      async start() {
        const startAt = Date.now()
        return { startAt, deadline: startAt + 180_000 }
      },
      async result(_runId: string, sessionId: string, score: number, _ticks: number, reason: string) {
        const userId = sessionId.includes('_p1_') ? 'c4_p1' : 'c4_p2'
        c4Results.set(userId, { userId, score, reason })
      },
      async decide(runId: string, reason: string) {
        const r1 = c4Results.get('c4_p1')
        const r2 = c4Results.get('c4_p2')
        const winner = r1 && r2 && r1.score !== r2.score ? (r1.score > r2.score ? 'c4_p1' : 'c4_p2') : null
        c4SettledWinner = winner
        return { instanceId: runId.replace(/^run_/, ''), status: 'SETTLED', reason, winnerUserId: winner }
      },
      async recover() {},
      async resumeOutcome() { return null },
      async close() {},
    }

    const c4Runtime = new AuthorityRuntime(c4Store as any, { reconnectMs: 15_000 })
    const c4Http = createServer()
    const c4Io = new Server(c4Http)
    const c4Clients: ReturnType<typeof connect>[] = []

    c4Io.on('connection', (socket) => {
      const userId = String(socket.handshake.auth.userId)
      const username = String(socket.handshake.auth.username ?? userId)
      const kind = String(socket.handshake.auth.kind ?? 'competition')
      socket.data.userId = userId
      socket.data.username = username
      socket.data.isGuest = false
      registerPresence(socket as any)
      c4Runtime.register(socket as any)
      if (kind === 'competition') {
        c4Runtime.registerCompetitionSocket(userId, c4InstanceId, socket as any)
      }
      socket.on('turn_match:move', (payload) => turnBasedPvpRuntime.handleMove(socket as any, payload))
      socket.on('turn_match:resign', (payload) => turnBasedPvpRuntime.handleResign(socket as any, payload))
      socket.on('turn_match:sync', (payload) => turnBasedPvpRuntime.handleSync(socket as any, payload))
      socket.on('disconnect', () => unregisterPresence(socket as any))
    })

    await new Promise<void>((resolve) => c4Http.listen(0, '127.0.0.1', resolve))
    const c4Port = (c4Http.address() as { port: number }).port
    const c4Url = `http://127.0.0.1:${c4Port}`

    try {
      const openC4 = (userId: string, username: string, kind: 'competition' | 'invite') => {
        const client = connect(c4Url, {
          transports: ['websocket'],
          auth: { userId, username, kind, connectVersion: CONNECT_4_AUTHORITY_VERSION },
          reconnection: false,
        })
        c4Clients.push(client)
        return new Promise<ReturnType<typeof connect>>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error(`Timeout connecting ${userId}/${kind}`)), 4000)
          client.once('connect', () => { clearTimeout(t); resolve(client) })
          client.once('connect_error', (err) => { clearTimeout(t); reject(err) })
        })
      }

      const aliceSock = await openC4('c4_p1', 'Alice', 'competition')
      const aliceInviteSock = await openC4('c4_p1', 'Alice', 'invite')
      const bobSock = await openC4('c4_p2', 'Bob', 'competition')

      let leakedInviteMatches = 0
      let soloAuthorityEvents = 0
      aliceInviteSock.on('competition:matched', () => { leakedInviteMatches++ })
      for (const sock of [aliceSock, bobSock]) {
        sock.on('authority:session', () => { soloAuthorityEvents++ })
        sock.on('authority:snapshot', () => { soloAuthorityEvents++ })
      }

      let aliceMatched: any = null
      let bobMatched: any = null
      let aliceState: any = null
      let bobState: any = null
      let aliceEnded: any = null
      let bobEnded: any = null
      let aliceOutcome: any = null
      let bobOutcome: any = null

      aliceSock.on('competition:matched', (p) => { aliceMatched = p })
      bobSock.on('competition:matched', (p) => { bobMatched = p })
      aliceSock.on('turn_match:state', (p) => { aliceState = p })
      bobSock.on('turn_match:state', (p) => { bobState = p })
      aliceSock.on('turn_match:ended', (p) => { aliceEnded = p })
      bobSock.on('turn_match:ended', (p) => { bobEnded = p })
      aliceSock.on('authority:outcome', (p) => { aliceOutcome = p })
      bobSock.on('authority:outcome', (p) => { bobOutcome = p })

      await c4Runtime.startReadyBracketMatches(c4InstanceId)

      const waitUntil = async (fn: () => boolean, timeoutMs = 5_000) => {
        const deadline = Date.now() + timeoutMs
        while (!fn()) {
          if (Date.now() > deadline) return false
          await new Promise((r) => setTimeout(r, 20))
        }
        return true
      }

      const started = await waitUntil(() => Boolean(aliceMatched && bobMatched && aliceState && bobState))
      check(
        'Connect 4 tournament pairs both humans in one shared live 1v1 PvP match with zero solo AI authority sessions',
        started &&
          c4ActivatedDirectly &&
          soloAuthorityEvents === 0 &&
          leakedInviteMatches === 0 &&
          aliceMatched?.matchId === bobMatched?.matchId &&
          aliceMatched?.opponentUsername === 'Bob' &&
          bobMatched?.opponentUsername === 'Alice' &&
          aliceState?.p1Username === 'Alice' &&
          aliceState?.p2Username === 'Bob' &&
          aliceState?.yourSeat === 'p1' &&
          bobState?.yourSeat === 'p2',
      )

      const matchId = aliceMatched.matchId as string
      // Exchange 6 alternating moves (Alice drops col 0, Bob drops col 1)
      for (let round = 0; round < 3; round++) {
        const expectedAfterAlice = round * 2 + 1
        aliceSock.emit('turn_match:move', { matchId, move: { col: 0, ply: aliceState.connect.revision } })
        await waitUntil(() => bobState?.turnNumber === expectedAfterAlice)
        const expectedAfterBob = round * 2 + 2
        bobSock.emit('turn_match:move', { matchId, move: { col: 1, ply: bobState.connect.revision } })
        await waitUntil(() => aliceState?.turnNumber === expectedAfterBob)
      }

      // Verify mid-match reconnect/resume restores live Connect 4 PvP board state
      bobSock.disconnect()
      const bobResumed = await openC4('c4_p2', 'Bob', 'competition')
      let bobResumedMatched: any = null
      let bobResumedState: any = null
      bobResumed.on('competition:matched', (p) => { bobResumedMatched = p })
      bobResumed.on('turn_match:state', (p) => { bobResumedState = p })
      bobResumed.on('turn_match:ended', (p) => { bobEnded = p })
      bobResumed.on('authority:outcome', (p) => { bobOutcome = p })
      bobResumed.emit('authority:resume', { instanceId: c4InstanceId })
      const c4ResumedOk = await waitUntil(() => Boolean(bobResumedMatched && bobResumedState?.turnNumber === 6))
      check(
        'Mid-match reconnect restores live Connect 4 tournament PvP board state without losing turns',
        c4ResumedOk && bobResumedMatched?.matchId === matchId && bobResumedState?.yourSeat === 'p2',
      )

      // Alice drops winning 4th disc in col 0
      aliceSock.emit('turn_match:move', { matchId, move: { col: 0, ply: aliceState.connect.revision } })
      const halftime = await waitUntil(() => aliceState?.connect?.starter === 'p2' && bobResumedState?.connect?.starter === 'p2')
      check('Connect 4 game one retains both users without any settlement', halftime && !aliceEnded && !bobEnded && c4Results.size===0)
      await new Promise(resolve=>setTimeout(resolve,5100))
      for (const col of [1,0,1,0,1,0,2,0]) {
        const mover = aliceState.activeTurn==='p1' ? aliceSock : bobResumed
        const ply = aliceState.connect.revision
        mover.emit('turn_match:move',{matchId,move:{col,ply}})
        if(!await waitUntil(()=>aliceState.connect.revision===ply+1))throw Error('Double Duel second board stalled')
      }
      const settled = await waitUntil(() => Boolean(aliceEnded && bobEnded && aliceOutcome && bobOutcome))
      check(
        'Winning Connect 4 PvP move ends match, settles tournament winner, notifies both players, and cleans up session',
        settled &&
          aliceEnded?.winnerSeat === 'p1' &&
          bobEnded?.winnerSeat === 'p1' &&
          c4SettledWinner === 'c4_p1' &&
          aliceOutcome?.winnerUserId === 'c4_p1' &&
          bobOutcome?.winnerUserId === 'c4_p1' &&
          aliceOutcome?.status === 'SETTLED' &&
          !turnBasedPvpRuntime.hasSession(matchId),
      )
    } finally {
      c4Runtime.close()
      c4Clients.forEach((c) => c.disconnect())
      await new Promise<void>((resolve) => c4Io.close(() => resolve()))
    }
  }finally{
    db.query.users.findFirst=originalFind
    pool.query=originalQuery
    await new Promise<void>(resolve=>io.close(()=>resolve()));await pool.end()
  }
  console.log(`Competition socket session: ${passes} PASS, ${failures} FAIL`)
  if(failures)process.exitCode=1
}
void main().catch(error=>{console.error(error.message);process.exitCode=1})
