import { tournamentTestDatabase } from './tournament-test-database'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { FIXED_TIMESTEP_SEC, getCertifiedGameIds, isCertifiedGame, TOURNAMENT_CAPACITIES, validatePrivateTournamentInput } from '@derasarium/shared'
import { pool } from '../packages/server/src/db/client'
import { COIN_TOURNAMENT_CONFIG_REVISION, freezeCoinTournamentTerms } from '../packages/server/src/competitions/tournamentRules'
import { ensureCoinTournamentCatalog } from '../packages/server/src/competitions/tournamentPersistence'
import { templateService } from '../packages/server/src/competitions/templateService'
import { readCoinTournamentCatalog, readPlayerInstance } from '../packages/server/src/competitions/playerReadModel'
import { createPrivateTournament } from '../packages/server/src/competitions/privateTournamentService'
import { AuthorityRuntime } from '../packages/server/src/competitions/authorityRuntime'
import { TournamentService } from '../packages/server/src/competitions/tournamentService'
import { getServerGamePlugin } from '../packages/server/src/games/registry'
import { AuthorityStore, defaultAuthorityCapTicks } from '../packages/server/src/competitions/authorityStore'

async function main() {
  const cleanup = await tournamentTestDatabase()
  const store = new AuthorityStore()
  const service = new TournamentService()
  process.env.ENABLE_COIN_TOURNAMENTS = 'true'
  try {
    const legacy: string[] = []
    for (const game of ['blitz-chess','memory-heist','prism-drop']) {
      for (const size of TOURNAMENT_CAPACITIES) {
        const key = [game,'COINS','STANDARD',size,COIN_TOURNAMENT_CONFIG_REVISION].join(':')
        const id = 'tmpl_coin_ko_' + createHash('sha256').update(key).digest('hex').slice(0,32)
        const terms = freezeCoinTournamentTerms(size)
        await pool.query(`INSERT INTO competition_templates(id,game_id,title,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,jurisdiction,enabled)
          VALUES($1,$2,'STANDARD','TOURNAMENT_BRACKET',$3,'COINS',$4,$5,'knockout-coins-v1','GLOBAL',true)`,[id,game,size,terms.entryMinor,game+'-rv001-v1'])
        await pool.query("INSERT INTO competition_products(template_id,game_id,product,terms,provenance) VALUES($1,$2,'STANDARD',$3,'COINS')",[id,game,terms])
        await pool.query("INSERT INTO competition_template_prizes(id,template_id,placement,amount_minor,currency) VALUES($1,$2,1,$3,'COINS')",[randomUUID(),id,terms.prizeMinor])
        legacy.push(id)
      }
    }
    const ids = await ensureCoinTournamentCatalog()
    assert.deepEqual(await ensureCoinTournamentCatalog(),ids)
    const templates = await templateService.listTemplates(ids)
    assert.equal(templates.filter(t=>isCertifiedGame(t.gameId,t.rulesVersion)).length,48)
    assert.ok(legacy.slice(8).every(id=>ids.includes(id)))
    const catalog = await readCoinTournamentCatalog(await templateService.listTemplates([...ids,...legacy]))
    for (const gameId of ['stack-tower','prism-drop','2048-blitz','brick-breaker','neon-snake']) {
      const plugin = getServerGamePlugin(gameId)!
      const cap = defaultAuthorityCapTicks(gameId)
      assert.equal(cap*FIXED_TIMESTEP_SEC,gameId==='stack-tower'?180:120)
      const simulate = () => {
        const state = plugin.createState(127)
        for (let tick=1; tick<=cap; tick++) {
          if (plugin.tick(state,FIXED_TIMESTEP_SEC,tick*1000*FIXED_TIMESTEP_SEC) || plugin.isFinished(state,cap)) {
            return {tick,score:plugin.getScore(state)}
          }
        }
        throw Error(gameId+' exceeded its cap')
      }
      const first = simulate()
      assert.deepEqual(simulate(),first)
      if (gameId==='stack-tower') assert.equal(first.tick,cap)
      console.log('PASS',gameId,'seeded runs agree within official clock')
    }
    assert.equal(catalog.length,48)
    assert.equal(new Set(catalog.map(t=>t.gameId+':'+t.participantCapacity)).size,48)
    console.log('PASS Upgrade preserves valid Prism rooms and lists only 48 current templates')
    const users = Array.from({length:16},(_,i)=>'matrix_player_'+i)
    for (const user of users) {
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified) VALUES($1,$1::text,'fixture',true)",[user])
      await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',100000,'matrix_fixture')",[randomUUID(),user])
    }
    for (const id of legacy.slice(0,8)) await assert.rejects(service.join(id,users[0]!),/TEMPLATE_RETIRED/)
    console.log('PASS All eight stale template IDs reject direct joins')
    // An older process must skip a full batch of newer rooms without
    // refunding them or starving the next supported room.
    const prism = catalog.find(t=>t.gameId==='prism-drop' && t.participantCapacity===2)!
    await pool.query(`INSERT INTO competition_instances(id,template_id,game_id,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,jurisdiction)
      SELECT 'aaa_future_'||n,id,game_id,format,participant_capacity,currency,entry_fee_minor,'prism-drop-future',skill_assessment_version,jurisdiction
      FROM competition_templates CROSS JOIN generate_series(1,100) n WHERE id=$1`, [prism.id])
    await pool.query(`INSERT INTO competition_tournaments(instance_id,terms,provenance,state)
      SELECT 'aaa_future_'||n,terms,'COINS','PLAYING' FROM competition_products CROSS JOIN generate_series(1,100) n WHERE template_id=$1`,[prism.id])
    await pool.query(`INSERT INTO competition_bracket_matches(id,instance_id,round,position,player1_id,player2_id,state)
      SELECT 'future_'||n,'aaa_future_'||n,1,0,$1,$2,'READY' FROM generate_series(1,100) n`,users.slice(0,2))
    // Exercise the real entry, rules binding, lease, receipt, replay, advancement
    // and payout paths. Engine-specific input is covered by the gameplay suites.
    for (const gameId of getCertifiedGameIds()) for (const participantCapacity of TOURNAMENT_CAPACITIES) {
      const config = {gameId,participantCapacity,entryFeeCoins:10}
      assert.ok(validatePrivateTournamentInput(config).valid)
      for (const key of ['rulesVersion','mode','durationSec','settings','format']) {
        assert.equal(validatePrivateTournamentInput({...config,[key]:'custom'}).valid,false)
      }
      const template = catalog.find(t=>t.gameId===gameId && t.participantCapacity===participantCapacity)!
      for (const privateRoom of [false,true]) {
        const room = privateRoom ? (await createPrivateTournament(users[0]!,config)).tournament : undefined
        const templateId = room?.templateId ?? template.id
        if (room) assert.equal(room.rulesVersion,template.rulesVersion)
        let id = room?.instanceId
        for (const user of users.slice(room ? 1 : 0,participantCapacity)) {
          const join = await service.join(templateId,user,Date.now(),room && {inviteCode:room.inviteCode})
          id ??= join.instanceId
          assert.equal(join.instanceId,id)
        }
        assert.ok(id)
        if (!privateRoom && template.id===prism.id) {
          await service.recover()
          const scheduled: string[] = []
          const scheduler = Object.assign(Object.create(AuthorityRuntime.prototype), {
            create: async (instanceId:string) => { scheduled.push(instanceId) },
          })
          await scheduler.startReadyBracketMatches()
          assert.deepEqual(scheduled,[id])
          const future = await pool.query("SELECT 1 FROM competition_tournaments WHERE instance_id LIKE 'aaa_future_%' AND state='PLAYING'")
          assert.equal(future.rowCount,100)
          console.log('PASS Unsupported rooms cannot starve recovery or the READY queue')
        } else await service.process(id)
        let winner = ''
        for (let i=0; i<participantCapacity; i++) {
          const slot: {id:string} | undefined = (await pool.query("SELECT id FROM competition_bracket_matches WHERE instance_id=$1 AND state='READY' ORDER BY round,position LIMIT 1",[id])).rows[0]
          assert.ok(slot)
          const run = await store.create(id,undefined,127,slot.id)
          assert.equal(run.version,template.rulesVersion)
          await store.activateDirectRun(run.id,run.capTicks*FIXED_TIMESTEP_SEC*1000)
          const [a,b] = run.sessions
          assert.ok(a && b)
          await store.result(run.id,a.sessionId,1,120,'CAP_REACHED')
          await store.result(run.id,b.sessionId,i===0 ? 1 : 0,120,'CAP_REACHED')
          await store.decide(run.id,'SERVER_RESULTS')
          if (i===0) {
            const replay: {state:string} = (await pool.query('SELECT state FROM competition_bracket_matches WHERE id=$1',[slot.id])).rows[0]
            assert.equal(replay.state,'READY')
          }
          winner = a.userId
        }
        await service.process(id)
        const view = await readPlayerInstance(id,winner)
        assert.equal(view?.tournament?.state,'SETTLED')
        assert.equal(view?.tournament?.playerState,'CHAMPION')
        const payouts = await pool.query("SELECT total_awarded_coins FROM coin_tournament_settlements WHERE competition_instance_id=$1 AND outcome='SETTLED'",[id])
        assert.equal(payouts.rowCount,1)
        assert.equal(Number(payouts.rows[0].total_awarded_coins),participantCapacity*(room?.entryFeeCoins ?? template.entryFeeMinor))
        console.log('PASS',gameId,participantCapacity,privateRoom?'private':'public','replay and settlement')
      }
    }
  } finally { await store.close(); await cleanup() }
}
main().catch(error=>{ console.error('FAIL bracket matrix',error); process.exitCode=1 })
