import { CONNECT_4_AUTHORITY_VERSION } from '@derasarium/shared';
// Exercise the real matchmaking middleware, not only the isolated board runtime.
import { fixtureSession } from './security-test-session';
import { tournamentTestDatabase } from './tournament-test-database';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { pool } from '../packages/server/src/db/client';
import { attachMatchmaking, waitForMatchmakingStartup } from '../packages/server/src/matchmaking';
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence';
import { COIN_TOURNAMENT_ENTRY_COINS } from '../packages/server/src/competitions/tournamentRules';

function once(socket: Socket, event: string, ignoreMatch?: string, afterRevision = -1) {
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Missing " + event)), 15_000);
    const receive = (value: any) => {
      if (ignoreMatch && value.matchId === ignoreMatch) return;
      if (afterRevision >= 0 && value.connect.revision <= afterRevision) return;
      socket.off(event, receive);
      clearTimeout(timer);
      resolve(value);
    };
    socket.on(event, receive);
  });
}

async function run() {
  const cleanup = await tournamentTestDatabase();
  process.env.ENABLE_COIN_TOURNAMENTS = 'true';
  const clients: Socket[] = [];
  const server = createServer();
  let hub: ReturnType<typeof attachMatchmaking> | undefined;
  try {
    await ensureCoinTournamentCatalog();
    const product = (await pool.query("SELECT template_id FROM competition_products WHERE game_id='connect-4' AND provenance='COINS' AND (terms->>'capacity')::int=2")).rows[0];
    hub = attachMatchmaking(server);
    await waitForMatchmakingStartup();
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing loopback endpoint');
    for (const user of ['seat_one', 'seat_two']) {
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'synthetic-test-only',true)", [user]);
      await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,'fixture')", [randomUUID(), user, COIN_TOURNAMENT_ENTRY_COINS]);
      const client = io('http://127.0.0.1:' + address.port, { transports: ['websocket'], auth: { connectVersion: CONNECT_4_AUTHORITY_VERSION, token: await fixtureSession(user) }, autoConnect: false, reconnection: false });
      clients.push(client);
      client.on('authority:probe', ack => ack());
      const connected = once(client, 'connect');
      client.connect();
      await connected;
    }
    const states = await Promise.all(clients.map(client => {
      const state = once(client, 'turn_match:state');
      client.emit('competition:join', { templateId: product.template_id });
      return state;
    }));
    const first = states.findIndex(state => state.yourSeat === 'p1');
    const matchId = states[0].matchId;
    if (first < 0 || !matchId || states[1].matchId !== matchId) throw Error('Missing direct tournament seats');
    console.log('PASS Direct tournament seats share a live board');
    let frame = states[first];
    const play = async (cols: number[]) => {
      for (const col of cols) {
        const mover = frame.activeTurn === 'p1' ? first : 1-first;
        const moved = once(clients[1-mover], 'turn_match:state', undefined, frame.connect.revision);
        clients[mover].emit('turn_match:move', { matchId: frame.matchId, move: { col, ply: frame.connect.revision } });
        frame = await moved;
      }
    };
    const sweep = [0,1,0,1,0,1,0];
    await play(sweep);
    if(frame.matchId!==matchId || frame.connect.starter!=='p2' || frame.connect.games[0].winner!=='p1' ||
       frame.connect.transitionMs<=0 || frame.ended || frame.p1ClockMs!==60000 || frame.p2ClockMs!==60000) throw Error('Double Duel intermission ' + JSON.stringify(frame.connect));
    console.log('PASS Game one keeps the same match with reversed colors and fresh clocks');
    await new Promise(resolve=>setTimeout(resolve,5100));
    const replay = once(clients[first], 'competition:matched');
    const replayBoard = once(clients[first], 'turn_match:state', matchId);
    const draw = once(clients[first], 'turn_match:ended');
    await play(sweep);
    if((await draw).winnerSeat!==null || (await replay).matchId===matchId) throw Error('Tied pair did not replay');
    frame = await replayBoard;
    if(frame.connect.games.length || frame.turnNumber || frame.yourSeat!=='p1') throw Error('Replay retained stale state');
    if(frame.connect.transitionMs<=0) throw Error('Replay missing intermission');
    console.log('PASS Tied pair starts a fresh Double Duel');
    await new Promise(resolve=>setTimeout(resolve,5100));
    await play(sweep);
    await new Promise(resolve=>setTimeout(resolve,5100));
    const finished = Promise.all([once(clients[first], 'turn_match:ended'), once(clients[first], 'authority:outcome')]);
    await play([1,0,1,0,1,0,2,0]);
    const [end,outcome] = await finished;
    if(end.matchId!==frame.matchId || end.winnerSeat!=='p1' || outcome.matchId!==end.matchId || end.finalState.connect.games.length!==2) throw Error('Unexpected terminal match');
    const winners = (await pool.query("SELECT winner_user_id FROM competition_tournaments WHERE instance_id=$1", [(await replay).instanceId])).rows;
    if(winners.length!==1 || winners[0].winner_user_id!==['seat_one','seat_two'][first])throw Error('Incorrect bracket advancement');
    console.log('PASS Winning the replay advances the correct account after both colors');
  } finally {
    clients.forEach(client => client.disconnect());
    if (hub) await new Promise<void>(resolve => hub!.close(() => resolve()));
    await cleanup();
  }
}

run().catch(error => { console.error('FAIL Tournament controller', error); process.exitCode = 1; });
