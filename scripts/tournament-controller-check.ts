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

function once(socket: Socket, event: string) {
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Missing " + event)), 15_000);
    socket.once(event, value => { clearTimeout(timer); resolve(value); });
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
      const client = io('http://127.0.0.1:' + address.port, { transports: ['websocket'], auth: { token: await fixtureSession(user) }, autoConnect: false, reconnection: false });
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
    const moved = once(clients[1-first], 'turn_match:state');
    clients[first].emit('turn_match:move', { matchId, move: { col: 0 } });
    if ((await moved).turnNumber !== 1) throw Error('Move did not advance the board');
    console.log('PASS Tournament move reaches the opposing seat through matchmaking');
    const finished = Promise.all([once(clients[first], 'turn_match:ended'), once(clients[first], 'authority:outcome')]);
    clients[1-first].emit('turn_match:resign', { matchId });
    if (!(await finished).every(result => result.matchId === matchId)) throw Error('Unexpected terminal match');
    console.log('PASS Tournament resignation reaches the correct board');
  } finally {
    clients.forEach(client => client.disconnect());
    if (hub) await new Promise<void>(resolve => hub!.close(() => resolve()));
    await cleanup();
  }
}

run().catch(error => { console.error('FAIL Tournament controller', error); process.exitCode = 1; });
