// Comprehensive Coins Knockout Tournament verification on isolated disposable schema.
import { tournamentTestDatabase } from './tournament-test-database';
import { createHash, randomUUID } from 'node:crypto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer } from 'node:http';
import { CHECKERS_AUTHORITY_VERSION, getCertifiedGameIds, PRISM_DROP_AUTHORITY_VERSION, TOURNAMENT_CAPACITIES } from '@derasarium/shared';
import { pool } from '../packages/server/src/db/client';
import { TournamentService } from '../packages/server/src/competitions/tournamentService';
import { AuthorityStore } from '../packages/server/src/competitions/authorityStore';
import { CoinTournamentAccountingAdapter } from '../packages/server/src/accounting/coinTournamentAdapter';
import { ensureCoinTournamentCatalog, ensureTournamentCatalog, tournamentLock, tournamentTx } from '../packages/server/src/competitions/tournamentPersistence';
import { COIN_TOURNAMENT_CONFIG_REVISION, COIN_TOURNAMENT_ENTRY_COINS, freezeCoinTournamentTerms } from '../packages/server/src/competitions/tournamentRules';
import { qualificationView } from '../packages/server/src/competitions/tournamentQualification';
import { readMyCompetitions, readPlayerInstance } from '../packages/server/src/competitions/playerReadModel';
import { competitionsRouter } from '../packages/server/src/routes/competitions';
import { moneyLabel } from '../packages/client/src/lib/competitionPresentation';
import { CompetitionQualification, CompetitionResult, CompetitionRules, CompetitionTerms } from '../packages/client/src/components/CompetitionUI';
import en from '../packages/client/src/locales/en.json';

let passes = 0, failures = 0;
let cleanup: (() => Promise<void>) | undefined;
function check(label: string, ok: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  ok ? passes++ : failures++;
}
async function rejects(label: string, fn: () => Promise<unknown>) {
  try { await fn(); check(label, false); } catch { check(label, true); }
}

const coinAccounting = new CoinTournamentAccountingAdapter(pool);
const service = new TournamentService(undefined, coinAccounting);
const primaryGame = 'prism-drop';
const secondaryGame = 'stack-tower';
let store: AuthorityStore;

async function coinBalance(userId: string): Promise<number> {
  const r = await pool.query("SELECT COALESCE(SUM(amount),0)::int AS coins FROM ledger_entries WHERE user_id=$1 AND currency='COINS'", [userId]);
  return Number(r.rows[0].coins);
}
async function grantCoins(userId: string, amount: number, tag: string) {
  await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',$3,$4)", [randomUUID(), userId, amount, `coin_test_grant:${tag}:${userId}`]);
}
async function root(id: string) { return (await pool.query('SELECT * FROM competition_tournaments WHERE instance_id=$1', [id])).rows[0]; }
async function brackets(id: string) { return (await pool.query('SELECT * FROM competition_bracket_matches WHERE instance_id=$1 ORDER BY round,position', [id])).rows; }

async function receiptFixture(id: string, match: any, kind: 'WIN' | 'DRAW' = 'WIN') {
  const run = await store.create(id, 120, 127, match.id);
  await tournamentTx(async c => {
    for (const [i, s] of run.sessions.entries()) {
      await c.query("UPDATE competition_authority_sessions SET status='COMPLETED',terminal_at=now() WHERE id=$1", [s.sessionId]);
      await c.query("INSERT INTO competition_authority_results(id,session_id,score,ticks,reason) VALUES($1,$2,$3,120,'COIN_TEST_RECEIPT')", [randomUUID(), s.sessionId, kind === 'DRAW' ? 10 : i === 0 ? 25 : 10]);
    }
    await c.query("UPDATE competition_authority_runs SET status='COMPLETED',terminal_at=now() WHERE id=$1", [run.id]);
    await c.query("INSERT INTO competition_authority_decisions(run_id,kind,winner_user_id,reason,result_ids) VALUES($1,$2,$3,'COIN_TEST_DECISION','[]')", [run.id, kind, kind === 'WIN' ? run.sessions[0].userId : null]);
  });
  if (match.round === 1 && kind === 'WIN' && (await brackets(id)).length === 1) {
    // Simulate a concurrent recovery sweep holding the instance lock as the final lands.
    let pending!: ReturnType<AuthorityStore['apply']>;
    await tournamentLock('tournament:' + id, async () => {
      pending = store.apply(run.id);
      for (let i = 0; i < 200 && (await root(id)).state !== 'FINALIZING'; i++)
        await new Promise(resolve => setTimeout(resolve, 10));
      check('contended final reaches the payout boundary', (await root(id)).state === 'FINALIZING');
      await new Promise(resolve => setTimeout(resolve, 100));
    });
    const outcome = await pending;
    check('contended final returns the committed winner instead of an intermediate round',
      outcome.status === 'SETTLED' && outcome.winnerUserId === run.sessions[0].userId);
    await service.process(id);
  } else await store.apply(run.id);
  return run;
}

async function finishFixture(id: string) {
  while ((await root(id)).state === 'PLAYING') {
    const ready = (await brackets(id)).filter(b => b.state === 'READY');
    if (!ready.length) throw Error('Coin bracket stalled');
    for (const b of ready) await receiptFixture(id, b, 'WIN');
  }
}

async function main() {
  cleanup = await tournamentTestDatabase();
  store = new AuthorityStore();

  // 1. Rules & 0% rake economics
  for (const cap of TOURNAMENT_CAPACITIES) {
    const t = freezeCoinTournamentTerms(cap);
    check(`coin terms ${cap}p: ${COIN_TOURNAMENT_ENTRY_COINS} entry, ${cap * COIN_TOURNAMENT_ENTRY_COINS} prize, 0% rake, STANDARD`,
      t.product === 'STANDARD' && t.currency === 'COINS' && t.rounding === 'WHOLE_COINS' &&
      t.entryMinor === COIN_TOURNAMENT_ENTRY_COINS && t.prizeMinor === cap * COIN_TOURNAMENT_ENTRY_COINS && t.marginMinor === 0 && t.subsidyMinor === 0 && t.prizeRateBps === 10000);
  }

  // 2. Catalog materialization and concurrent idempotency
  const certifiedGames = getCertifiedGameIds();
  const expectedProducts = certifiedGames.length * TOURNAMENT_CAPACITIES.length;
  const [ids1, ids2] = await Promise.all([ensureCoinTournamentCatalog(), ensureCoinTournamentCatalog()]);
  const coinProducts = (await pool.query("SELECT * FROM competition_products WHERE provenance='COINS'")).rows;
  const current = (await pool.query("SELECT id,rules_version FROM competition_templates WHERE game_id='checkers' AND id=ANY($1::text[])", [ids1])).rows;
  const old = TOURNAMENT_CAPACITIES.map(size => 'tmpl_coin_ko_' + createHash('sha256')
    .update(['checkers','COINS','STANDARD',size,COIN_TOURNAMENT_CONFIG_REVISION].join(':')).digest('hex').slice(0,32));
  check('Only current 3+1 Checkers templates are advertised across all bracket sizes',
    current.length === TOURNAMENT_CAPACITIES.length && current.every(t => !old.includes(t.id) && t.rules_version === CHECKERS_AUTHORITY_VERSION));
  const cycles = (await pool.query('SELECT count(*)::int AS n FROM competition_special_cycles')).rows[0].n;
  check('coin catalog creates one STANDARD template per certified game and supported capacity',
    ids1.length === expectedProducts && ids2.length === expectedProducts && coinProducts.length === expectedProducts &&
    coinProducts.every(p => p.product === 'STANDARD' && p.cycle_id === null) &&
    certifiedGames.every(game => TOURNAMENT_CAPACITIES.every(capacity => coinProducts.some(p => p.game_id === game && p.terms.capacity === capacity))));
  check('coin catalog creates zero promotional special cycles', cycles === 0);

  // DB constraint rejects promotional COINS product
  await rejects('DB rejects PROMO product with COINS provenance', async () => {
    await pool.query("INSERT INTO competition_templates(id,game_id,title,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,jurisdiction,enabled) VALUES('tmpl_bad_coin_promo',$1,'PROMO','TOURNAMENT_BRACKET',4,'COINS',$2,$3,'knockout-coins-v1','GLOBAL',true)", [primaryGame, COIN_TOURNAMENT_ENTRY_COINS, PRISM_DROP_AUTHORITY_VERSION]);
    await pool.query("INSERT INTO competition_products(template_id,game_id,product,terms,cycle_id,provenance) VALUES('tmpl_bad_coin_promo',$1,'PROMO','{}',NULL,'COINS')", [primaryGame]);
  });

  // 3. Seed test users
  const users = Array.from({ length: 18 }, (_, i) => `coin_ko_player_${i}`);
  for (const u of users) {
    await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'test-only',true)", [u]);
    if (u !== users[17]) await grantCoins(u, 1000, 'initial');
  }
  const templateFor = (game: string, capacity: number) => coinProducts.find(p => p.game_id === game && p.terms.capacity === capacity)!.template_id as string;

  // 4. Insufficient balance, retry, cancel & waiting timeout
  await rejects('insufficient Coins balance rejected on join', () => service.join(templateFor(primaryGame, 2), users[17]));
  check('rejected join leaves zero coin reservations', (await pool.query('SELECT count(*)::int AS n FROM coin_tournament_reservations WHERE user_id=$1', [users[17]])).rows[0].n === 0);

  await grantCoins(users[17], 500, 'topup');
  const joinedWait = await service.join(templateFor(primaryGame, 2), users[17]);
  check(`funded Coin join debits ${COIN_TOURNAMENT_ENTRY_COINS} Coin(s) immediately`, (await coinBalance(users[17])) === 500 - COIN_TOURNAMENT_ENTRY_COINS && joinedWait.currency === 'COINS');
  check('coin join writes zero rows to sandbox or commercial GEL tables',
    (await pool.query('SELECT count(*)::int AS n FROM sandbox_entry_reservations')).rows[0].n === 0 &&
    (await pool.query('SELECT count(*)::int AS n FROM commercial_operations')).rows[0].n === 0);

  await service.cancel(joinedWait.instanceId, users[17]);
  check(`leaving waiting Coin room refunds ${COIN_TOURNAMENT_ENTRY_COINS} Coin(s) exactly`, (await coinBalance(users[17])) === 500);
  const cancelledView = await readPlayerInstance(joinedWait.instanceId, users[17]);
  check('cancelled Coin room reports entryReturned=true and currency=COINS',
    cancelledView?.status === 'CANCELLED' && cancelledView.currency === 'COINS' && cancelledView.participants[0].entryReturned === true);

  // Waiting timeout voids & refunds
  const timeoutJoin = await service.join(templateFor(secondaryGame, 4), users[17]);
  await service.process(timeoutJoin.instanceId, Date.now() + 200000);
  await service.process(timeoutJoin.instanceId, Date.now() + 200000);
  const expired = await root(timeoutJoin.instanceId);
  const timeoutSettlement = (await pool.query('SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1', [timeoutJoin.instanceId])).rows[0];
  check('timed-out unfilled Coin room refunds without starting a bracket',
    expired.state === 'VOIDED' && expired.void_reason === 'WAITING_TIMEOUT' && !expired.winner_user_id &&
    (await brackets(timeoutJoin.instanceId)).length === 0 && (await coinBalance(users[17])) === 500 &&
    timeoutSettlement?.outcome === 'REFUNDED' && timeoutSettlement.total_awarded_coins === 0);

  // 5. Full 2 / 4 / 8 / 16-player Coin knockout brackets + conservation of Coins
  for (const capacity of TOURNAMENT_CAPACITIES) {
    const entrants = users.slice(0, capacity);
    const beforeBalances = await Promise.all(entrants.map(coinBalance));
    const beforeSum = beforeBalances.reduce((a, b) => a + b, 0);
    const game = capacity === 4 ? secondaryGame : capacity === 8 ? "checkers" : primaryGame;
    const tid = templateFor(game, capacity);

    const [first, duplicate, ...remaining] = await Promise.all([
      service.join(tid, entrants[0]), service.join(tid, entrants[0]), ...entrants.slice(1).map(u => service.join(tid, u)),
    ]);
    const joins = [first, ...remaining];
    const instId = joins[0].instanceId;
    check(`${capacity}p Coin bracket fills one shared instance`,
      joins.every(j => j.instanceId === instId) && new Set(joins.map(j => j.seatIndex)).size === capacity && (await root(instId)).state === 'CAPTURING');

    const afterLockRetry = await service.join(tid, entrants[0]);
    const reservations = (await pool.query('SELECT user_id,amount_coins FROM coin_tournament_reservations WHERE competition_instance_id=$1', [instId])).rows;
    check(`${capacity}p concurrent and full-room retries retain one Coin seat and debit`,
      [duplicate, afterLockRetry].every(r => r.instanceId === instId && r.seatIndex === first.seatIndex) &&
      reservations.length === capacity && entrants.every(user => reservations.some(r => r.user_id === user && r.amount_coins === COIN_TOURNAMENT_ENTRY_COINS)) &&
      (await coinBalance(entrants[0])) === beforeBalances[0] - COIN_TOURNAMENT_ENTRY_COINS);

    await Promise.all([service.process(instId), service.process(instId)]);
    const initial = await brackets(instId);
    check(`${capacity}p Coin bracket creates ${capacity - 1} matches with no byes`,
      initial.length === capacity - 1 && initial.filter(b => b.round === 1).length === capacity / 2);

    // Semifinal/early settlement must fail
    const premature = await coinAccounting.settleCompetition({
      competitionInstanceId: instId,
      winnerUserId: entrants[0],
      prizeCoins: capacity * COIN_TOURNAMENT_ENTRY_COINS,
      idempotencyKey: `premature:${instId}`,
    });
    check(`${capacity}p cannot settle Coin tournament before Final`, !premature.success);

    if (game === "checkers") {
      const match = initial[0];
      const draw = await receiptFixture(instId, match, 'DRAW');
      await store.apply(draw.id);
      const replay = (await brackets(instId)).find(b => b.id === match.id);
      const history = (await pool.query('SELECT * FROM matches_history WHERE id=$1', [draw.matchId])).rows[0];
      check('Checkers draw keeps bracket slots and history and advances neither player',
        replay.state === 'READY' && !replay.winner_user_id &&
        replay.player1_id === match.player1_id && replay.player2_id === match.player2_id &&
        history.status === 'DRAW' && history.player1_id === match.player1_id && history.player2_id === match.player2_id);
      const next = await receiptFixture(instId, replay);
      const played = (await pool.query('SELECT * FROM matches_history WHERE id=$1', [next.matchId])).rows[0];
      check('Checkers replay swaps live colors exactly once and scores the right bracket player',
        next.sessions[0].userId === match.player2_id && next.sessions[1].userId === match.player1_id &&
        played.winner_id === match.player2_id && played.score_p1 === 10 && played.score_p2 === 25);
    }

    // Test draw rematch on 4p
    if (capacity === 4) {
      const drawn = await receiptFixture(instId, initial[0], 'DRAW');
      await store.apply(drawn.id);
      check('Coin bracket draw rematches same pair without advancing',
        (await brackets(instId)).find(b => b.id === initial[0].id).state === 'READY');
    }

    await finishFixture(instId);
    const end = await root(instId);
    // Repeated apply is idempotent
    await Promise.all(Array.from({ length: 3 }, () => store.apply(end.final_run_id)));

    const afterBalances = await Promise.all(entrants.map(coinBalance));
    const afterSum = afterBalances.reduce((a, b) => a + b, 0);
    const settlements = (await pool.query('SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1', [instId])).rows;
    const prize = capacity * COIN_TOURNAMENT_ENTRY_COINS;
    check(`${capacity}p Coin tournament settles once with 0% rake (total Coins strictly conserved)`,
      end.state === 'SETTLED' && settlements.length === 1 && settlements[0].outcome === 'SETTLED' && afterSum === beforeSum &&
      settlements[0].winner_user_id === end.winner_user_id && settlements[0].total_captured_coins === prize && settlements[0].total_awarded_coins === prize &&
      entrants.every((user, i) => afterBalances[i] === beforeBalances[i] - COIN_TOURNAMENT_ENTRY_COINS + (user === end.winner_user_id ? prize : 0)));
    const qualification = await qualificationView(end.winner_user_id, game);
    check(`${capacity}p Coin tournament grants zero GEL qualification progress`, qualification.promo.progress === 0 && qualification.gift.progress === 0);
  }

  // 6. Active mid-bracket void refunds all captured Coins
  const voidEntrants = users.slice(0, 2);
  const voidBefore = await Promise.all(voidEntrants.map(coinBalance));
  const voidJoins = await Promise.all(voidEntrants.map(u => service.join(templateFor(primaryGame, 2), u)));
  await service.process(voidJoins[0].instanceId);
  await service.requestVoid(voidJoins[0].instanceId, 'BOTH_DISCONNECTED');
  await service.process(voidJoins[0].instanceId);
  const voidAfter = await Promise.all(voidEntrants.map(coinBalance));
  check('active Coin tournament void refunds 100% of captured Coins to every player',
    (await root(voidJoins[0].instanceId)).state === 'VOIDED' && voidAfter[0] === voidBefore[0] && voidAfter[1] === voidBefore[1]);
  check('unrelated refund reasons stay private',
    !(await readPlayerInstance(voidJoins[0].instanceId, voidEntrants[0]))?.tournament?.refundReason);

  const latencyJoins = await Promise.all(voidEntrants.map(u => service.join(templateFor(primaryGame, 2), u)));
  const latencyId = latencyJoins[0].instanceId;
  await service.process(latencyId);
  const retries = (await root(latencyId)).terms.config.recoveryAttempts;
  for (let i = 0; i <= retries; i++) {
    const run = await store.create(latencyId, 120, 127, (await brackets(latencyId))[0].id);
    const outcome = await store.decide(run.id, 'LATENCY_ADMISSION_FAILED', undefined, true);
    const polled = await readPlayerInstance(latencyId, voidEntrants[0]);
    if (i < retries) {
      check('admission retry ' + (i + 1) + ' stays open without a refund notice',
        outcome.status === 'ROUND_COMPLETE' && !polled?.tournament?.refundReason);
    } else {
      check('terminal admission refund survives a missed socket outcome',
        outcome.status === 'VOIDED' && outcome.reason === 'LATENCY_ADMISSION_FAILED' &&
        polled?.status === 'VOIDED' && polled.tournament?.refundReason === outcome.reason);
    }
  }
  const history = await readMyCompetitions(voidEntrants[1]);
  check('opponent history retains the admission refund notice',
    history.find(row => row.id === latencyId)?.tournament?.refundReason === 'LATENCY_ADMISSION_FAILED');
  check('nonparticipants receive no refund details',
    !(await readPlayerInstance(latencyId, users[17]))?.tournament?.refundReason);

  // Recreate a funded bracket frozen by the previous release. Never mutate
  // materialized terms to emulate the upgrade.
  for (const retiredGame of ['connect-4','checkers','blitz-chess','memory-heist','peakguess']) {
    const legacyId = 'inst_' + randomUUID(), slot = randomUUID();
    const oldPlayers = users.slice(0, 2);
    const oldBalances = await Promise.all(oldPlayers.map(coinBalance));
    const legacyTerms = freezeCoinTournamentTerms(2);
    const oldTemplate = retiredGame==='peakguess' ? 'tmpl_coin_ko_'+randomUUID().replaceAll('-','') : templateFor(retiredGame,2);
    await tournamentTx(async c => {
      if (retiredGame==='peakguess') {
        await c.query(`INSERT INTO competition_templates(id,game_id,title,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,jurisdiction,enabled)
          VALUES($1,'peakguess','STANDARD','TOURNAMENT_BRACKET',2,'COINS',$2,'peakguess-rv001-v1','knockout-coins-v1','GLOBAL',true)`,[oldTemplate,legacyTerms.entryMinor]);
        await c.query(`INSERT INTO competition_products(template_id,game_id,product,terms,cycle_id,provenance)
          VALUES($1,'peakguess','STANDARD',$2,NULL,'COINS')`,[oldTemplate,legacyTerms]);
      }
      await c.query(`INSERT INTO competition_instances(id,template_id,game_id,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,jurisdiction)
        SELECT $1,id,game_id,format,participant_capacity,currency,entry_fee_minor,$3,skill_assessment_version,jurisdiction
        FROM competition_templates WHERE id=$2`, [legacyId,oldTemplate,retiredGame+'-rv001-v1']);
      await c.query("INSERT INTO competition_instance_prizes(id,instance_id,placement,amount_minor,currency) VALUES($1,$2,1,$3,'COINS')",
        [randomUUID(),legacyId,legacyTerms.prizeMinor]);
      await c.query("INSERT INTO competition_tournaments(instance_id,terms,provenance) VALUES($1,$2,'COINS')",[legacyId,legacyTerms]);
    });
    if (retiredGame==='peakguess') {
      let blocked=false;
      try { await service.join(oldTemplate,oldPlayers[0]!); } catch(e) { blocked=e instanceof Error && e.message==='TEMPLATE_RETIRED'; }
      check('Old PeakGuess invitations cannot reserve coins',blocked);
    }
    for (const [seat,userId] of oldPlayers.entries()) {
      const entry = {competitionInstanceId:legacyId,userId};
      const reserved = await coinAccounting.reserveEntry({...entry,amountCoins:legacyTerms.entryMinor,idempotencyKey:`tournament-reserve:${legacyId}:${userId}`});
      if(!reserved.success) throw Error('Legacy fixture reserve failed');
      await pool.query("INSERT INTO competition_participants(id,instance_id,user_id,seat_index,entry_fee_minor,status) VALUES($1,$2,$3,$4,$5,'REGISTERED')",
        [randomUUID(),legacyId,userId,seat,legacyTerms.entryMinor]);
      const captured = await coinAccounting.captureEntry({...entry,idempotencyKey:`tournament-capture:${legacyId}:${userId}`});
      if(!captured.success) throw Error('Legacy fixture capture failed');
    }
    await pool.query("UPDATE competition_instances SET status='LOCKED',locked_at=now(),current_participants=2 WHERE id=$1",[legacyId]);
    await pool.query("UPDATE competition_tournaments SET state='CAPTURING' WHERE instance_id=$1",[legacyId]);
    await pool.query("UPDATE competition_tournaments SET state='PLAYING',seed=42,seeded_order=$2,seed_commitment=$3,captured_at=now() WHERE instance_id=$1",
      [legacyId,JSON.stringify(oldPlayers),createHash('sha256').update(JSON.stringify(oldPlayers)).digest('hex')]);
    await pool.query("INSERT INTO competition_bracket_matches(id,instance_id,round,position,player1_id,player2_id,state) VALUES($1,$2,1,0,$3,$4,'READY')",
      [slot,legacyId,...oldPlayers]);
    let refused=false;
    try { await store.create(legacyId,120,127,slot); }
    catch(error) { refused = error instanceof Error && error.message==='TEMPLATE_RETIRED'; }
    check(retiredGame+' cannot restart a retired v1 bracket',refused &&
      !(await pool.query('SELECT 1 FROM competition_authority_runs WHERE instance_id=$1',[legacyId])).rowCount);
    await service.recover();
    await service.process(legacyId);
    const retired = await root(legacyId);
    const refunds = (await pool.query('SELECT outcome,total_awarded_coins FROM coin_tournament_settlements WHERE competition_instance_id=$1',[legacyId])).rows;
    check(retiredGame+' recovery refunds both captured v1 entries exactly once without awarding a prize',
      retired.state==='VOIDED' && retired.void_reason==='TEMPLATE_RETIRED' && !retired.winner_user_id &&
      refunds.length===1 && refunds[0].outcome==='REFUNDED' && Number(refunds[0].total_awarded_coins)===0 &&
      (await Promise.all(oldPlayers.map(coinBalance))).every((balance,i)=>balance===oldBalances[i]));

  }

  // 7. Zero spillover into GEL tables
  check('entire Coin tournament suite wrote zero rows to sandbox_ledger_entries or commercial_postings',
    (await pool.query('SELECT count(*)::int AS n FROM sandbox_ledger_entries')).rows[0].n === 0 &&
    (await pool.query('SELECT count(*)::int AS n FROM commercial_postings')).rows[0].n === 0);

  // 8. HTTP API separation (COINS vs GEL) + feature flag
  check('dormant GEL tournament catalog provisions no products', (await ensureTournamentCatalog()).length === 0);
  const app = express();
  app.use(cookieParser());
  app.use('/api/competitions', competitionsRouter);
  const server = createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}/api/competitions`;
  try {
    const coinRes = await (await fetch(`${baseUrl}/templates?currency=COINS`)).json() as any;
    check('GET /templates?currency=COINS returns the certified Coin STANDARD catalog with promosEnabled=false',
      coinRes.playerMode === 'coins' && coinRes.joiningAvailable === true && coinRes.templates.length === expectedProducts &&
      coinRes.templates.every((t: any) => t.currency === 'COINS' && t.tournament?.product === 'STANDARD' && t.tournament?.promosEnabled === false));

    const coinFiltered = await (await fetch(`${baseUrl}/templates?currency=COINS&gameId=${secondaryGame}`)).json() as any;
    check('Coin catalog game filter returns every capacity for only the selected game',
      coinFiltered.templates.length === TOURNAMENT_CAPACITIES.length && coinFiltered.templates.every((t: any) => t.gameId === secondaryGame));

    const gelRes = await (await fetch(`${baseUrl}/templates`)).json() as any;
    check('default GET /templates (GEL) never mixes Coin templates into GEL catalog',
      gelRes.playerMode === 'sandbox' && gelRes.templates.every((t: any) => t.currency === 'GEL'));

    process.env.ENABLE_COIN_TOURNAMENTS = 'false';
    const disabledRes = await (await fetch(`${baseUrl}/templates?currency=COINS`)).json() as any;
    check('ENABLE_COIN_TOURNAMENTS=false cleanly closes Coin tournament catalog',
      disabledRes.playerMode === 'coins' && disabledRes.joiningAvailable === false && disabledRes.templates.length === 0);
    await rejects('ENABLE_COIN_TOURNAMENTS=false blocks Coin joins', () => service.join(templateFor(primaryGame, 2), users[0]));
    delete process.env.ENABLE_COIN_TOURNAMENTS;

    // 9. UI formatting & zero promotional rendering for Coin cards (EN)
    const largeBracket = freezeCoinTournamentTerms(16);
    const duel = freezeCoinTournamentTerms(2);
    check('moneyLabel formats COINS as whole integers and GEL in tetri',
      moneyLabel(largeBracket.entryMinor, 'COINS') === `${largeBracket.entryMinor} COINS` &&
      moneyLabel(largeBracket.prizeMinor, 'COINS') === `${largeBracket.prizeMinor} COINS` && moneyLabel(500, 'GEL') === '5.00 GEL');

    const sampleCoinCard = coinRes.templates[0];
    const i18n = i18next.createInstance();
    await i18n.init({ resources: { en: { translation: en } }, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false } });
    for (const lang of ['en']) {
      await i18n.changeLanguage(lang);
      const render = (el: React.ReactNode) => renderToStaticMarkup(React.createElement(I18nextProvider, { i18n }, el));
      const qual = render(React.createElement(CompetitionQualification, { template: sampleCoinCard }));
      check(`${lang} Coin card renders zero Promo/Gift qualification markup`, qual === '');
      const termsHtml = render(React.createElement(CompetitionTerms, { entryMinor: largeBracket.entryMinor, prizeMinor: largeBracket.prizeMinor, currency: 'COINS' }));
      check(`${lang} Coin terms show the current entry and frozen prize`,
        termsHtml.includes('<dd>1 Coin</dd>') && termsHtml.includes(`<dd>${largeBracket.prizeMinor} Coins</dd>`));
      const rulesHtml = render(React.createElement(CompetitionRules, { template: sampleCoinCard }));
      check(`${lang} Coin rules link /coins instead of /sandbox-notice`, rulesHtml.includes('href="/coins"') && !rulesHtml.includes('href="/sandbox-notice"'));
      const resHtml = render(React.createElement(CompetitionResult, {
        instance: { ...sampleCoinCard, id: 'c_inst', templateId: sampleCoinCard.id, status: 'SETTLED', currentParticipants: 2, winnerUserId: 'u1', participants: [{ userId: 'u1', score: 25, prizeWonMinor: duel.prizeMinor, status: 'SUBMITTED' }, { userId: 'u2', score: 10, prizeWonMinor: 0, status: 'SUBMITTED' }] },
        userId: 'u1',
      }));
      check(`${lang} Coin result displays the currency and frozen prize`,
        resHtml.includes(i18n.t('competition.coinsLabel')) && resHtml.includes(`<strong>${duel.prizeMinor} Coins</strong>`));
    }
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

main()
  .catch(e => { console.error(e); failures++; })
  .finally(async () => {
    await store?.close();
    if (cleanup) await cleanup();
    console.log(`\nCoin tournaments check: ${passes} passed, ${failures} failed`);
    process.exit(failures ? 1 : 0);
  });
