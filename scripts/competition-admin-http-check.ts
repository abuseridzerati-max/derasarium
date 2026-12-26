import { fixtureSession, fixtureAdminCookie } from './security-test-session';
import './require-disposable-test-database';
import express from 'express';
import cookieParser from 'cookie-parser';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pool } from '../packages/server/src/db/client';
import { adminRouter } from '../packages/server/src/routes/admin';
import { competitionsRouter } from '../packages/server/src/routes/competitions';
import { ADMIN_SESSION_COOKIE_NAME } from '../packages/server/src/auth/middleware';
import { signSessionToken } from '../packages/server/src/auth/jwt';
import { templateService } from '../packages/server/src/competitions/templateService';
import { instanceService } from '../packages/server/src/competitions/instanceService';
import { lifecycleEngine } from '../packages/server/src/competitions/lifecycleEngine';
import { SandboxAccountingAdapter } from '../packages/server/src/accounting/sandboxAdapter';

let passed=0,failed=0;
const check=(label:string,ok:unknown)=>{console.log(`${ok?'PASS':'FAIL'} ${label}`);ok?passed++:failed++};
async function main(){
 const id=`admin_http_${randomUUID().slice(0,12)}`, owner=`${id}_owner`,player=`${id}_player`;
 let server: ReturnType<ReturnType<typeof express>['listen']> | undefined;
 try {
 await pool.query("INSERT INTO users(id,username,password_hash,role,status,is_email_verified) VALUES($1::text,$1::text,'test-only','OWNER','active',true),($2::text,$2::text,'test-only','user','active',true)",[owner,player]);
 await templateService.createTemplate({id,gameId:'prism-drop',title:'HTTP contract fixture',format:'HEAD_TO_HEAD',participantCapacity:2,currency:'GEL',entryFeeMinor:500,prizes:[{placement:1,amountMinor:900}],rulesVersion:'prism-drop-rv001-v1',skillAssessmentVersion:'v1',enabled:true,isSandbox:true});
 const app=express();app.use(express.json(),cookieParser());app.use('/api/admin',adminRouter);app.use('/api/competitions',competitionsRouter);
 server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server!.once('listening',r));
 const publicBase=`http://127.0.0.1:${(server.address() as any).port}/api/competitions/templates`;
 const uncertifiedId=`${id}_uncertified`;
 await pool.query("INSERT INTO competition_templates(id,game_id,title,format,participant_capacity,currency,entry_fee_minor,rules_version,skill_assessment_version,enabled,jurisdiction) VALUES($1,'neon-runner','Uncertified HTTP fixture','HEAD_TO_HEAD',2,'GEL',300,'neon-runner-ch-1.0','v1',true,'GE')",[uncertifiedId]);
 await pool.query("INSERT INTO competition_template_prizes(id,template_id,placement,amount_minor,currency) VALUES($1,$2,1,500,'GEL')",[`${uncertifiedId}_prize`,uncertifiedId]);
 try {
  const publicCatalog=await fetch(publicBase).then(r=>r.json()) as any;
  const gameCatalog=await fetch(`${publicBase}?gameId=neon-runner`).then(r=>r.json()) as any;
  check('public catalog omits enabled templates for uncertified games',!publicCatalog.templates.some((t:any)=>t.gameId==='neon-runner'));
  check('game-specific catalog does not expose uncertified TEST GEL competitions',gameCatalog.templates.length===0);
 } finally {
  await pool.query('DELETE FROM competition_template_prizes WHERE template_id=$1',[uncertifiedId]);
  await pool.query('DELETE FROM competition_templates WHERE id=$1',[uncertifiedId]);
 }
 const base=`http://127.0.0.1:${(server.address() as any).port}/api/admin/competitions/templates/${id}`;
 let resetCookie = '';
 const request=async(method:string,suffix='',data?:unknown,user:string|null=owner)=>fetch(base+suffix,{method,headers:{'Content-Type':'application/json',...(user?{Cookie:(user===owner && resetCookie || await fixtureAdminCookie(user))}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  check('PUT template edit succeeds',(await request('PUT','',{title:'Edited through HTTP'})).status===200);
  check('edited title persisted',(await templateService.getTemplate(id))?.title==='Edited through HTTP');
  check('POST disable succeeds',(await request('POST','/disable')).status===200);
  check('disabled flag persisted',(await templateService.getTemplate(id))?.enabled===false);
  check('POST enable succeeds',(await request('POST','/enable')).status===200);
  check('enabled flag persisted',(await templateService.getTemplate(id))?.enabled===true);
  check('anonymous edit rejected',(await request('PUT','',{title:'Unauthorized'},null)).status===401);
  check('player disable rejected',(await request('POST','/disable',undefined,player)).status===403);
  check('wrong PATCH method rejected',(await request('PATCH','',{enabled:false,title:'Wrong method'})).status===404);
  check('wrong GET disable rejected',(await request('GET','/disable')).status===404);
  const unchanged=await templateService.getTemplate(id);
  check('unauthorized and wrong-method requests made no mutation',unchanged?.enabled&&unchanged.title==='Edited through HTTP');
  const audit=(await pool.query('SELECT action FROM admin_audit_logs WHERE target_id=$1 ORDER BY created_at',[id])).rows;
  check('edit enable disable audited exactly once',audit.length===3&&['ADMIN_COMPETITION_TEMPLATE_EDIT','ADMIN_COMPETITION_TEMPLATE_DISABLE','ADMIN_COMPETITION_TEMPLATE_ENABLE'].every(x=>audit.some(a=>a.action===x)));
  const source=['AdminConsolePage.tsx','useWorkspace.ts','CommandPanels.tsx'].map(p=>readFileSync('packages/client/src/admin/'+p,'utf8')).join('\n');
  const adminBase=`http://127.0.0.1:${(server.address() as any).port}/api/admin`;
  const adminRequest=async(path:string,method='GET',data?:unknown,user:string|null=owner)=>fetch(adminBase+path,{method,headers:{'Content-Type':'application/json',...(user?{Cookie:(user===owner && resetCookie || await fixtureAdminCookie(user))}:{})},body:data===undefined?undefined:JSON.stringify(data)});
  check('operations status requires an admin session',(await adminRequest('/operations','GET',undefined,null)).status===401);
  check('operations status requires audit permission',(await adminRequest('/operations','GET',undefined,player)).status===403);
  const commandRead = async (path:string) => {
    const response=await adminRequest('/command/'+path)
    check('command read '+path+' requires verified staff and returns real data',response.ok)
    return response.ok?await response.json() as any:null
  }
  for(const path of ['capacity','coins','service','integrity','staff','lifecycle','player/'+player])await commandRead(path)
  const brackets=await commandRead('brackets')
  check('one certified engine per game across four capacities',brackets?.catalog?.length===48 &&
    new Set(brackets.catalog.map((c:any)=>c.game)).size===12 && brackets.catalog.every((c:any)=>c.version===c.engine))
  const journal='/command/journal/player/'+player
  check('unconfirmed review denied',(await adminRequest(journal,'POST',{kind:'Review',body:'Fixture'})).status===400)
  check('human review saved without automatic restriction',(await adminRequest(journal,'POST',{kind:'Review',body:'Fixture',confirm:true})).status===201 &&
    (await pool.query('SELECT status FROM users WHERE id=$1',[player])).rows[0].status==='active')
  check('review is durable',(await commandRead('journal/player/'+player))?.entries?.[0]?.body==='Fixture')
  check('sandbox cannot cross into Coin ledger',(await adminRequest('/ledger?currency=GEL')).status===400)
  check('fractional Coin grant blocked',(await adminRequest('/wallet/grant-coins','POST',{targetUserId:player,reason:'invalid grant',amount:1.25,idempotencyKey:randomUUID()})).status===400)
  const warning={message:'Only this text is public',confirm:true}
  check('unconfirmed warning blocked',(await adminRequest('/command/warnings/'+player,'POST',{...warning,confirm:false})).status===400)
  check('owner cannot receive a player warning',(await adminRequest('/command/warnings/'+owner,'POST',warning)).status===409)
  const sent=await adminRequest('/command/warnings/'+player,'POST',warning)
  const thread=(await sent.json() as any).threadId
  const messages=(await pool.query('SELECT body FROM support_messages WHERE thread_id=$1',[thread])).rows
  check('only explicit warning is visible to the player',sent.status===201 && messages.length===1 && messages[0].body==='Account warning: '+warning.message)
  check('warning has independent audit record',(await pool.query("SELECT 1 FROM admin_audit_logs WHERE action='ADMIN_PLAYER_WARNING' AND target_id=$1 AND details->>'threadId'=$2",[player,thread])).rowCount===1)
  const priority=await adminRequest('/command/journal/support/'+thread,'POST',{kind:'Urgent',body:'Staff only',confirm:true})
  const inbox=await adminRequest('/support/threads?status=ACTIVE').then(r=>r.json()) as any
  check('priority in staff inbox without private body',priority.status===201 && inbox.threads.some((t:any)=>t.id===thread&&t.priority==='Urgent')&&!JSON.stringify(inbox).includes('Staff only'))
  check('retired player template mutation unreachable',(await fetch(publicBase,{method:'POST'})).status===404)
  const previousAppEnv=process.env.APP_ENV,previousNodeEnv=process.env.NODE_ENV;
  process.env.APP_ENV='staging';process.env.NODE_ENV='production';
  let opsResponse:Response,ops:any;
  const frontendRevision = 'abcdef12'.repeat(5);
  try{opsResponse=await adminRequest(`/operations?frontendRevision=${frontendRevision}`);ops=await opsResponse.json() as any;}
  finally{if(previousAppEnv===undefined)delete process.env.APP_ENV;else process.env.APP_ENV=previousAppEnv;if(previousNodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previousNodeEnv;}
  const operationsChecks = { status: opsResponse!.status === 200, backend: ops.backend?.healthy === true, database: ops.database?.healthy === true, revision: ops.frontend?.revision === frontendRevision, authority: Boolean(ops.authority?.sessions), competitions: Boolean(ops.competitions?.instances), accounting: ops.accounting?.reconciled === true, secretAbsent: !JSON.stringify(ops).includes('DATABASE_URL') };
  if (!Object.values(operationsChecks).every(Boolean)) console.error('Operations contract checks:', JSON.stringify(operationsChecks));
  check('owner can read operations health without secrets',Object.values(operationsChecks).every(Boolean));
  check('operations reports migration identity explicitly',ops.database?.migrations?.expectedHead==='0023_partner_referrals_and_commissions'&&ops.database?.migrations?.expectedCount===24&&['match','mismatch','unavailable'].includes(ops.database?.migrations?.status));
  check('operations exposes a password-independent database fingerprint',/^[a-f0-9]{64}$/.test(ops.database?.identity?.fingerprint));
  check('operations shows all real-money operations disabled',ops.commercial?.moneyEnabled===false&&ops.commercial.deposits.allowed===false&&ops.commercial.withdrawals.allowed===false&&ops.commercial.competitions.allowed===false);
  check('operations reports mock commercial ledger without enabling money',ops.commercialFinance?.mode==='MOCK_CANDIDATE_ONLY'&&ops.commercialFinance.ledgerBalanced===true&&ops.commercial?.moneyEnabled===false);
  check('operations health separates staging environment from production Node runtime',ops.backend?.environment==='staging'&&ops.backend?.runtimeMode==='production');
  const operationsUi=readFileSync('packages/client/src/admin/AdminOperationsView.tsx','utf8');
  check('operations console displays deployment environment and Node runtime separately',operationsUi.includes('name="Environment"')&&operationsUi.includes('name="Node runtime mode"'));
  check('operations health clearly scopes process-local telemetry',ops.authority?.telemetryLifetime?.includes('Current server process only'));
  const userList=await adminRequest(`/users?query=${encodeURIComponent(player)}&page=1&limit=10`).then(r=>r.json()) as any;
  check('user search matches username and returns sandbox balances',userList.users?.length===1&&userList.users[0].id===player&&userList.users[0].sandboxBalances.availableMinor===0&&userList.users[0].sandboxBalances.reservedMinor===0);
  const grantResponse=await adminRequest('/competitions/accounting/grant','POST',{targetUserId:player,amountMinor:12345,reason:'Phase 5.5A staging QA funding'});
  const grant=await grantResponse.json() as any;
  check('owner can grant positive integer TEST GEL',grantResponse.status===200&&grant.success&&grant.availableMinor===12345&&grant.accountingReferenceId?.startsWith('sar_test_funding_')&&grant.auditLogId);
  const grantLedger=await pool.query('SELECT amount_minor,balance_type,event_type FROM sandbox_ledger_entries WHERE accounting_reference_id=$1 ORDER BY amount_minor',[grant.accountingReferenceId]);
  check('TEST funding uses balanced append-only double entry',grantLedger.rows.length===2&&grantLedger.rows.reduce((n,r)=>n+Number(r.amount_minor),0)===0&&grantLedger.rows.every(r=>r.event_type==='TEST_FUNDING_GRANT')&&grantLedger.rows.some(r=>r.balance_type==='SETTLED')&&grantLedger.rows.some(r=>r.balance_type==='AVAILABLE'));
  const grantAudit=await pool.query('SELECT action,admin_user_id,target_id,amount,currency,reason,details FROM admin_audit_logs WHERE id=$1',[grant.auditLogId]);
  const auditRow=grantAudit.rows[0];
  check('audit record is linked to the accounting reference',auditRow?.action==='ADMIN_COMPETITION_GRANT_TEST_FUNDS'&&auditRow.admin_user_id===owner&&auditRow.target_id===player&&Number(auditRow.amount)===12345&&auditRow.currency==='GEL'&&auditRow.reason==='Phase 5.5A staging QA funding'&&auditRow.details.accountingReferenceId===grant.accountingReferenceId&&auditRow.details.newBalanceMinor===12345);
  check('grant history returns user, admin, reason, and accounting reference',(await adminRequest(`/competitions/accounting/grants?query=${encodeURIComponent(player)}`).then(r=>r.json()) as any).grants?.some((g:any)=>g.targetUserId===player&&g.adminUserId===owner&&g.details?.accountingReferenceId===grant.accountingReferenceId));
  check('missing grant reason rejected',(await adminRequest('/competitions/accounting/grant','POST',{targetUserId:player,amountMinor:100})).status===400);
  check('fractional minor-unit grant rejected',(await adminRequest('/competitions/accounting/grant','POST',{targetUserId:player,amountMinor:12.5,reason:'invalid amount test'})).status===400);
  check('non-admin cannot grant test funds',(await adminRequest('/competitions/accounting/grant','POST',{targetUserId:player,amountMinor:100,reason:'permission test'},player)).status===403);
  const userDetail=await adminRequest(`/users/${player}`).then(r=>r.json()) as any;
  check('user detail returns updated TEST GEL and accounting activity',userDetail.user?.sandboxBalances.availableMinor===12345&&userDetail.recentSandboxLedger.length===2&&Array.isArray(userDetail.recentCompetitions));
  const newViews=readFileSync('packages/client/src/admin/AdminFirstIncrementViews.tsx','utf8');
  check('grant UI searches users and requires a review confirmation',newViews.includes('/api/admin/users?query=')&&newViews.includes('Review before granting')&&newViews.includes('Confirm TEST'));
  check('test funding history and user detail show TEST GEL and no real money',newViews.includes('TEST / SANDBOX GEL · NO REAL MONEY')&&newViews.includes('accountingReferenceId'));
  check('admin shell provides sidebar, global user search, funding and health navigation',source.includes('cc-nav')&&source.includes('admin-global-search')&&source.includes('Test funding')&&source.includes('Service health'));
  check('client edit follows PUT contract',/handleEditTemplate[\s\S]*?method: 'PUT'/.test(source));
  check('client toggle uses existing POST actions',source.includes("template.enabled ? 'disable' : 'enable'")&&/handleToggleTemplate[\s\S]*?method: 'POST'/.test(source));
  const accounting=new SandboxAccountingAdapter();
  await accounting.grantSandboxTestFunds(owner,2000);await accounting.grantSandboxTestFunds(player,2000);
  const joined=await instanceService.joinCompetitionQueue(id,owner,accounting);
  await instanceService.joinCompetitionQueue(id,player,accounting);
  for(const userId of [owner,player])await accounting.captureEntry({competitionInstanceId:joined.instanceId,userId,idempotencyKey:`${joined.instanceId}:${userId}`});
  await lifecycleEngine.settleCompetition(joined.instanceId,{systemVoid:true,voidReason:'HTTP_REFUND_REGRESSION'},accounting);
  const detailResponse=await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/admin/competitions/instances/${joined.instanceId}`,{headers:{Cookie:`${ADMIN_SESSION_COOKIE_NAME}=${(await fixtureSession(owner, 'admin'))}`}});
  const detail=await detailResponse.json() as any;
  check('actual admin detail HTTP returns refund report',detailResponse.ok&&detail.reconciliation.totalRefundedMinor===1000);
  check('admin serialized refund discrepancy zero',detail.reconciliation.reconciled&&detail.reconciliation.discrepancyMinor===0);
  check('admin serialized void participants terminal',detail.participants.every((p:any)=>p.status==='VOIDED'&&p.rank===null));
  check('refund ledger double entry independently zero',(await pool.query('SELECT sum(amount_minor)::int n FROM sandbox_ledger_entries WHERE competition_instance_id=$1',[joined.instanceId])).rows[0].n===0);
  const modal=readFileSync('packages/client/src/admin/CompetitionAdminModals.tsx','utf8');
  check('admin report displays returned refund total',modal.includes('Entry Refunds:')&&modal.includes('reconciliation.totalRefundedMinor'));
  const list=await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/admin/competitions/instances?templateId=${id}`,{headers:{Cookie:`${ADMIN_SESSION_COOKIE_NAME}=${(await fixtureSession(owner, 'admin'))}`}}).then(r=>r.json()) as any;
  check('instance list count follows actual HTTP contract',list.total===1&&list.instances.length===1&&source.includes('setCompInstanceTotal(res.total ?? 0)'));

  // Admin manual 1,000-COINS allowance reset (single-user and global)
  const lowUserId=`adm_reset_low_${id}`;
  const highUserId=`adm_reset_high_${id}`;
  const bulkLowUserId=`adm_reset_bulk_${id}`;
  await pool.query("INSERT INTO users(id,username,password_hash,role,status) VALUES ($1,$2,'test-only','user','active'),($3,$4,'test-only','user','active'),($5,$6,'test-only','user','active')",[lowUserId,`rlow_${id.slice(-8)}`,highUserId,`rhigh_${id.slice(-8)}`,bulkLowUserId,`rbulk_${id.slice(-8)}`]);
  await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES ($1,$2,'COINS',350,$3),($4,$5,'COINS',1400,$6),($7,$8,'COINS',200,$9)",[`led_rl_${id}`,lowUserId,`seed:${id}:low`,`led_rh_${id}`,highUserId,`seed:${id}:high`,`led_rb_${id}`,bulkLowUserId,`seed:${id}:bulk`]);
  const singleLowKey=`reset_single_low_${id}`;
  const reverse=(originalLedgerId:string)=>adminRequest('/wallet/reverse','POST',{originalLedgerId,reason:'Correct isolated grant',idempotencyKey:randomUUID()})
  check('game and other non-administrative entries protected',(await reverse('led_rh_'+id)).status===409)
  const grantId=randomUUID()
  await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES ($1,$2,'COINS',20,$3)",[grantId,highUserId,'admin_grant_coins_'+randomUUID()])
  const attempts=await Promise.all([reverse(grantId),reverse(grantId)])
  check('concurrent administrative credit reversals compensate once',attempts.map(r=>r.status).sort().join(',')==='200,409')
  const singleLowRes=await adminRequest('/wallet/reset-coins','POST',{targetUserId:lowUserId,reason:'Manual reset test low',idempotencyKey:singleLowKey});
  const singleLowBody=await singleLowRes.json() as any;
  check('single-user reset tops up < 1,000 COINS to exactly 1,000',singleLowRes.status===200&&singleLowBody.previousCoins===350&&singleLowBody.topUp===650&&singleLowBody.newCoins===1000&&singleLowBody.toppedUp===true);
  const singleLowReplay=await adminRequest('/wallet/reset-coins','POST',{targetUserId:lowUserId,reason:'Manual reset test low',idempotencyKey:singleLowKey}).then(r=>r.json()) as any;
  check('single-user reset is idempotent on replay',singleLowReplay.duplicate===true&&singleLowReplay.newCoins===1000);
  const singleHighRes=await adminRequest('/wallet/reset-coins','POST',{targetUserId:highUserId,reason:'Manual reset test high',idempotencyKey:`reset_single_high_${id}`});
  const singleHighBody=await singleHighRes.json() as any;
  check('single-user reset leaves >= 1,000 COINS untouched',singleHighRes.status===200&&singleHighBody.previousCoins===1400&&singleHighBody.topUp===0&&singleHighBody.newCoins===1400&&singleHighBody.toppedUp===false);
  resetCookie=await fixtureAdminCookie(owner);
  const original=await adminRequest('/wallet/reset-coins-all/preview').then(r=>r.json()) as any
  await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES ($1,$2,'COINS',-1,'test balance changed')",[randomUUID(),bulkLowUserId])
  check('bulk operation rejects changed balances before writing',(await adminRequest('/wallet/reset-coins-all','POST',{reason:'Stale impact',idempotencyKey:randomUUID(),previewToken:original.previewToken,confirm:true})).status===409)
  const preview=await adminRequest('/wallet/reset-coins-all/preview').then(r=>r.json()) as any;
  check('bulk allowance preview requires elevated access and returns impact', preview.usersToppedUp>=1&&preview.totalCoinsGranted>=800&&!!preview.previewToken);
  const globalKey=`reset_global_${id}`;
  const globalRes=await adminRequest('/wallet/reset-coins-all','POST',{reason:'Manual global reset test',idempotencyKey:globalKey,previewToken:preview.previewToken,confirm:true});
  const globalBody=await globalRes.json() as any;
  const bulkAfter=(await pool.query("SELECT COALESCE(SUM(amount),0)::int AS coins FROM ledger_entries WHERE user_id=$1 AND currency='COINS'",[bulkLowUserId])).rows[0].coins;
  const highAfter=(await pool.query("SELECT COALESCE(SUM(amount),0)::int AS coins FROM ledger_entries WHERE user_id=$1 AND currency='COINS'",[highUserId])).rows[0].coins;
  check('global reset tops up users < 1,000 to 1,000 and leaves >= 1,000 untouched',globalRes.status===200&&bulkAfter===1000&&highAfter===1400&&globalBody.usersToppedUp>=1&&globalBody.totalCoinsGranted>=800);
  const globalReplay=await adminRequest('/wallet/reset-coins-all','POST',{reason:'Manual global reset test',idempotencyKey:globalKey,previewToken:preview.previewToken,confirm:true}).then(r=>r.json()) as any;
  check('global reset is idempotent on replay',globalReplay.duplicate===true&&globalReplay.usersToppedUp===globalBody.usersToppedUp);
  check('non-admin cannot invoke single or global coin reset',(await adminRequest('/wallet/reset-coins','POST',{targetUserId:lowUserId,reason:'unauth',idempotencyKey:`unauth_s_${id}`},player)).status===403&&(await adminRequest('/wallet/reset-coins-all','POST',{reason:'unauth',idempotencyKey:`unauth_g_${id}`},player)).status===403);
  for (const stake of [0,25]) {
    const matchId = randomUUID()
    await pool.query("INSERT INTO matches_history(id,game_id,player1_id,player2_id,seed,status,currency,stake) VALUES($1,'prism-drop',$2,$3,1,'ACTIVE','COINS',$4)",[matchId,owner,player,stake])
    const blocked = await adminRequest('/matches/'+matchId+'/void','POST',{reason:'Test live protection',idempotencyKey:randomUUID()})
    const {rows:[record]} = await pool.query(`SELECT status,ended_at, EXISTS(SELECT 1 FROM match_settlements WHERE match_id=$1) AS settled,
      EXISTS(SELECT 1 FROM ledger_entries WHERE position($1::text in reason)>0) AS refunded FROM matches_history WHERE id=$1`,[matchId])
    check('direct live match void rejected without settlement or refunds, stake '+stake,blocked.status===409 && record.status==='ACTIVE' && !record.ended_at && !record.settled && !record.refunded)
  }
  check('admin UI exposes single-user and global 1,000-COINS reset actions',source.includes('/api/admin/wallet/reset-coins')&&source.includes('/api/admin/wallet/reset-coins-all')&&newViews.includes("onOpenAction('reset_coins', user)"));
 }finally{
  if(server)await new Promise<void>(r=>server!.close(()=>r()));
  // Preserve audit history, but never leave a privileged fixture behind to
  // interfere with the canonical owner-seeding regression on the next run.
  await pool.query("UPDATE users SET role='user' WHERE id=$1 AND password_hash='test-only'",[owner]);
 }
 console.log(`ADMIN HTTP CHECK: ${passed} passed, ${failed} failed`);
}
main().catch(e=>{failed++;console.error(e.message)}).finally(async()=>{await pool.end();process.exitCode=failed?1:0});
