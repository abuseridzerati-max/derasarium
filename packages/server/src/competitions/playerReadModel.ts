import { displayGameScore } from '../games/playerScores';
/** Read-only player projections. Queue selection and all financial decisions stay in the domain. */
import { pool } from '../db/client'
import { instanceService } from './instanceService'
import { isMockTemplate } from '../config/stagingMockCommercial'
import {
  HISTORY_DEFAULT_PAGE_SIZE,
  HISTORY_MAX_PAGE_SIZE,
  isCertifiedGame,
  type BracketMatchView,
  type CompetitionTemplate,
  type CursorPaginationMeta,
  type PlayerTournamentView,
  type TournamentCapacity,
  type TournamentCardInfo,
} from '@derasarium/shared'
import { encodeHistoryCursor } from '../utils/cursorPagination'
import { cycleFromRow } from './tournamentPersistence'
import { qualificationView } from './tournamentQualification'
import { roundName } from './tournamentRules'

export async function readTournamentCatalog(templates:CompetitionTemplate[],viewerId?:string,now=Date.now()) {
  const rows=(await pool.query(`SELECT p.*,row_to_json(cy) AS cycle FROM competition_products p LEFT JOIN competition_special_cycles cy ON cy.id=p.cycle_id WHERE p.template_id=ANY($1::text[]) AND p.provenance='SANDBOX'`,[templates.map(t=>t.id)])).rows;
  const tracks=new Map(await Promise.all([...new Set(rows.map(r=>r.game_id as string))].map(async game=>[game,await qualificationView(viewerId,game,now)] as const)));
  const productOrder={STANDARD:0,PROMO:1,GIFT:2};
  return templates.filter(t=>t.gameId!=='peakguess'&&rows.some(r=>r.template_id===t.id)).map(template=>{
    const row=rows.find(r=>r.template_id===template.id)!,progress=tracks.get(row.game_id)!,cycle=row.cycle?cycleFromRow(row.cycle):null;
    const ticket=row.product==='GIFT'?progress.gift:progress.promo;
    const eligibility:TournamentCardInfo['eligibility']=!viewerId?'SIGN_IN':row.product==='STANDARD'?'AVAILABLE':
      !cycle||now<new Date(cycle.opensAt).getTime()||now>=new Date(cycle.cutoffAt).getTime()?'CLOSED':ticket.targetCycleId===cycle.id&&ticket.ticketStatus==='CONSUMED'?'USED':ticket.targetCycleId===cycle.id&&ticket.ticketStatus==='AVAILABLE'?'AVAILABLE':'QUALIFY';
    const next=(product:string)=>{const c=rows.find(r=>r.game_id===row.game_id&&r.product===product)?.cycle;return c?cycleFromRow(c):null};
    return {...template,participantCapacity:row.terms.capacity,entryFeeMinor:row.terms.entryMinor,currency:'GEL',
      prizes:[{id:`public_${template.id}`,templateId:template.id,placement:1,amountMinor:row.terms.prizeMinor,currency:'GEL'}],
      tournament:{product:row.product,cycle,eligibility,...progress,nextPromoCycle:next('PROMO'),nextGiftCycle:next('GIFT')}} as CompetitionTemplate;
  }).sort((a,b)=>['prism-drop','penalty-clash','stack-tower','2048-blitz','neon-snake','memory-heist','brick-breaker','blitz-chess','connect-4','checkers','lexiduel','spot-the-difference'].indexOf(a.gameId)-['prism-drop','penalty-clash','stack-tower','2048-blitz','neon-snake','memory-heist','brick-breaker','blitz-chess','connect-4','checkers','lexiduel','spot-the-difference'].indexOf(b.gameId)||productOrder[a.tournament!.product]-productOrder[b.tournament!.product]||a.participantCapacity-b.participantCapacity);
}

export async function readCoinTournamentCatalog(templates:CompetitionTemplate[],viewerId?:string) {
  const rows=(await pool.query(`SELECT p.* FROM competition_products p WHERE p.template_id=ANY($1::text[]) AND p.provenance='COINS' AND p.product='STANDARD'`,[templates.map(t=>t.id)])).rows;
  const emptyTrack={progress:0,threshold:0,ticketStatus:null,targetCycleId:null,expiresAt:null};
  return templates.filter(t=>isCertifiedGame(t.gameId,t.rulesVersion)&&rows.some(r=>r.template_id===t.id)).map(template=>{
    const row=rows.find(r=>r.template_id===template.id)!;
    const eligibility:TournamentCardInfo['eligibility']=!viewerId?'SIGN_IN':'AVAILABLE';
    return {...template,participantCapacity:row.terms.capacity,entryFeeMinor:row.terms.entryMinor,currency:'COINS',
      prizes:[{id:`public_${template.id}`,templateId:template.id,placement:1,amountMinor:row.terms.prizeMinor,currency:'COINS'}],
      tournament:{product:'STANDARD',cycle:null,eligibility,promosEnabled:false,promo:emptyTrack,gift:emptyTrack,nextPromoCycle:null,nextGiftCycle:null}} as CompetitionTemplate;
  }).sort((a,b)=>['prism-drop','penalty-clash','stack-tower','2048-blitz','neon-snake','memory-heist','brick-breaker','blitz-chess','connect-4','checkers','lexiduel','spot-the-difference'].indexOf(a.gameId)-['prism-drop','penalty-clash','stack-tower','2048-blitz','neon-snake','memory-heist','brick-breaker','blitz-chess','connect-4','checkers','lexiduel','spot-the-difference'].indexOf(b.gameId)||a.participantCapacity-b.participantCapacity);
}

export async function readCatalogRooms(templateIds: string[], viewerId?: string) {
  if (!templateIds.length) return []
  const rows = await pool.query<{id:string}>(`SELECT DISTINCT ON (ci.template_id) ci.id
    FROM competition_instances ci LEFT JOIN competition_tournaments t ON t.instance_id=ci.id WHERE ci.template_id = ANY($1::text[])
    AND (
      (ci.status='PENDING_ENTRANTS' AND ci.current_participants<ci.participant_capacity)
      OR (t.cycle_id IS NOT NULL AND ci.status IN ('LOCKED','ACTIVE'))
      OR ($2::text IS NOT NULL AND ci.status IN ('LOCKED','ACTIVE') AND EXISTS (
        SELECT 1 FROM competition_participants cp
        WHERE cp.instance_id=ci.id AND cp.user_id=$2 AND cp.rank IS NULL
      ))
    )
    ORDER BY ci.template_id,
      CASE WHEN $2::text IS NOT NULL AND EXISTS (
        SELECT 1 FROM competition_participants cp WHERE cp.instance_id=ci.id AND cp.user_id=$2 AND cp.rank IS NULL
      ) THEN 0 ELSE 1 END,
      ci.created_at ASC`, [templateIds, viewerId ?? null])
  const instances = await Promise.all(rows.rows.map(row => instanceService.getPublicInstanceSummary(row.id)))
  return instances.filter(Boolean).map(instance => ({ id:instance!.id,templateId:instance!.templateId,
    currentParticipants:instance!.currentParticipants,participantCapacity:instance!.participantCapacity,
    status:instance!.status,entryFeeMinor:instance!.entryFeeMinor,currency:instance!.currency,prizes:instance!.prizes,
    viewerJoined:Boolean(viewerId&&instance!.participants.some((p:{userId:string})=>p.userId===viewerId)) }))
}

function refundNotice(root: { state: string; void_reason: string | null }, hasMatch: boolean): Pick<PlayerTournamentView, 'refundReason'> {
  return hasMatch && root.state === 'VOIDED' && root.void_reason === 'LATENCY_ADMISSION_FAILED'
    ? { refundReason: 'LATENCY_ADMISSION_FAILED' }
    : {};
}

export async function readPlayerInstance(id: string,viewerId?:string) {
  const instance = await instanceService.getPublicInstanceSummary(id)
  if (!instance) return null
  const [decision, returned, privRes] = await Promise.all([
    pool.query(`SELECT d.kind FROM competition_authority_decisions d JOIN competition_authority_runs r ON r.id=d.run_id
      WHERE r.instance_id=$1 AND d.applied_at IS NOT NULL LIMIT 1`, [id]),
    pool.query<{user_id:string}>(`SELECT user_id FROM sandbox_entry_reservations WHERE competition_instance_id=$1
      AND status IN ('RELEASED','REFUNDED') UNION SELECT user_id FROM commercial_operations
      WHERE competition_instance_id=$1 AND kind='ENTRY' AND status IN ('RELEASED','REFUNDED')
      UNION SELECT user_id FROM coin_tournament_reservations WHERE competition_instance_id=$1
      AND status IN ('RELEASED','REFUNDED')`, [id]),
    pool.query<{creator_user_id:string;invite_code:string;title:string;host_username:string;expires_at:Date}>(
      `SELECT pt.creator_user_id, pt.invite_code, pt.title, u.username AS host_username, pt.expires_at
       FROM private_tournaments pt JOIN users u ON u.id = pt.creator_user_id
       WHERE pt.instance_id = $1 LIMIT 1`,
      [id],
    ),
  ])
  const priv = privRes.rows[0]
  const viewerAllowedPrivate = Boolean(
    priv &&
      viewerId &&
      (priv.creator_user_id === viewerId ||
        instance.participants.some((p: { userId: string }) => p.userId === viewerId)),
  )
  const privateTournament = viewerAllowedPrivate && priv
    ? {
        inviteCode: priv.invite_code,
        title: priv.title,
        hostUsername: priv.host_username,
        expiresAt: new Date(priv.expires_at).toISOString(),
      }
    : undefined
  const tournament=instance.format==='TOURNAMENT_BRACKET'?await readTournamentInstance(id,viewerId):undefined;
  return {...instance,...tournament?{tournament}:{},...privateTournament?{privateTournament}:{}, resultKind:tournament?(instance.status==='SETTLED'?'WIN':instance.status==='VOIDED'?'VOID':null):decision.rows[0]?.kind ?? null,
    participants:instance.participants.map((p:{userId:string;score?:number|null}) => ({...p,
      score:displayGameScore(instance.gameId,p.score??null,'tournament-history'),
      entryReturned:instance.entryFeeMinor===0 || returned.rows.some(r=>r.user_id===p.userId)}))}
}

export interface ReadMyCompetitionsPageOptions {
  limit?: number;
  cursor?: { ts: Date | string; id: string } | null;
}

export async function readMyCompetitionsPage(
  userId: string,
  options: ReadMyCompetitionsPageOptions = {},
): Promise<{ instances: any[]; pagination: CursorPaginationMeta }> {
  const limit = Math.min(
    HISTORY_MAX_PAGE_SIZE,
    Math.max(1, Math.floor(options.limit ?? HISTORY_DEFAULT_PAGE_SIZE)),
  );
  const fetchLimit = limit + 1;
  const cursor = options.cursor ?? null;

  // Query 1: Keyset-paginated slice backed by idx_comp_part_user_registered.
  // Operator-only mock competitions never become normal player discovery.
  const pageRes = cursor
    ? await pool.query<{
        id: string;
        template_id: string;
        game_id: string;
        format: string;
        participant_capacity: number;
        currency: string;
        entry_fee_minor: number;
        rules_version: string;
        skill_assessment_version: string;
        jurisdiction: string;
        status: string;
        current_participants: number;
        match_id: string | null;
        winner_user_id: string | null;
        created_at: Date;
        registered_at: Date;
      }>(
        `SELECT ci.id, ci.template_id, ci.game_id, ci.format, ci.participant_capacity,
                ci.currency, ci.entry_fee_minor, ci.rules_version, ci.skill_assessment_version,
                ci.jurisdiction, ci.status, ci.current_participants, ci.match_id, ci.winner_user_id,
                ci.created_at, cp.registered_at
         FROM competition_participants cp
         JOIN competition_instances ci ON ci.id = cp.instance_id
         WHERE cp.user_id = $1
           AND ci.template_id NOT LIKE 'tmpl_staging_mock_7i_%'
           AND (cp.registered_at, cp.instance_id) < ($2::timestamptz, $3::text)
         ORDER BY cp.registered_at DESC, cp.instance_id DESC
         LIMIT $4`,
        [
          userId,
          cursor.ts instanceof Date ? cursor.ts.toISOString() : new Date(cursor.ts).toISOString(),
          cursor.id,
          fetchLimit,
        ],
      )
    : await pool.query<{
        id: string;
        template_id: string;
        game_id: string;
        format: string;
        participant_capacity: number;
        currency: string;
        entry_fee_minor: number;
        rules_version: string;
        skill_assessment_version: string;
        jurisdiction: string;
        status: string;
        current_participants: number;
        match_id: string | null;
        winner_user_id: string | null;
        created_at: Date;
        registered_at: Date;
      }>(
        `SELECT ci.id, ci.template_id, ci.game_id, ci.format, ci.participant_capacity,
                ci.currency, ci.entry_fee_minor, ci.rules_version, ci.skill_assessment_version,
                ci.jurisdiction, ci.status, ci.current_participants, ci.match_id, ci.winner_user_id,
                ci.created_at, cp.registered_at
         FROM competition_participants cp
         JOIN competition_instances ci ON ci.id = cp.instance_id
         WHERE cp.user_id = $1
           AND ci.template_id NOT LIKE 'tmpl_staging_mock_7i_%'
         ORDER BY cp.registered_at DESC, cp.instance_id DESC
         LIMIT $2`,
        [userId, fetchLimit],
      );

  const filtered = pageRes.rows.filter((r) => !isMockTemplate(r.template_id));
  const hasMore = filtered.length > limit;
  const pageRows = hasMore ? filtered.slice(0, limit) : filtered;

  if (pageRows.length === 0) {
    return { instances: [], pagination: { limit, hasMore: false, nextCursor: null } };
  }

  const instanceIds = pageRows.map((r) => r.id);
  const bracketIds = pageRows.filter((r) => r.format === 'TOURNAMENT_BRACKET').map((r) => r.id);

  // Bounded batched queries (<= 9 total queries per page regardless of page size)
  const [
    prizesRes,
    participantsRes,
    decisionsRes,
    returnedRes,
    privRes,
    tournamentsRes,
    bracketsRes,
    lastScoresRes,
  ] = await Promise.all([
    pool.query<{ instance_id: string; placement: number; amount_minor: number; currency: string }>(
      `SELECT instance_id, placement, amount_minor, currency
       FROM competition_instance_prizes
       WHERE instance_id = ANY($1::text[])
       ORDER BY instance_id, placement ASC`,
      [instanceIds],
    ),
    pool.query<{
      instance_id: string;
      user_id: string;
      seat_index: number;
      rank: number | null;
      score: number | null;
      prize_won_minor: number;
      status: string;
    }>(
      `SELECT instance_id, user_id, seat_index, rank, score, prize_won_minor, status
       FROM competition_participants
       WHERE instance_id = ANY($1::text[])
       ORDER BY instance_id, seat_index ASC`,
      [instanceIds],
    ),
    pool.query<{ instance_id: string; kind: string }>(
      `SELECT DISTINCT ON (r.instance_id) r.instance_id, d.kind
       FROM competition_authority_decisions d
       JOIN competition_authority_runs r ON r.id = d.run_id
       WHERE r.instance_id = ANY($1::text[]) AND d.applied_at IS NOT NULL
       ORDER BY r.instance_id, d.applied_at DESC`,
      [instanceIds],
    ),
    pool.query<{ instance_id: string; user_id: string }>(
      `SELECT competition_instance_id AS instance_id, user_id
       FROM sandbox_entry_reservations
       WHERE competition_instance_id = ANY($1::text[]) AND status IN ('RELEASED', 'REFUNDED')
       UNION
       SELECT competition_instance_id AS instance_id, user_id
       FROM commercial_operations
       WHERE competition_instance_id = ANY($1::text[]) AND kind = 'ENTRY' AND status IN ('RELEASED', 'REFUNDED')
       UNION
       SELECT competition_instance_id AS instance_id, user_id
       FROM coin_tournament_reservations
       WHERE competition_instance_id = ANY($1::text[]) AND status IN ('RELEASED', 'REFUNDED')`,
      [instanceIds],
    ),
    pool.query<{
      instance_id: string;
      creator_user_id: string;
      invite_code: string;
      title: string;
      host_username: string;
      expires_at: Date;
    }>(
      `SELECT pt.instance_id, pt.creator_user_id, pt.invite_code, pt.title, u.username AS host_username, pt.expires_at
       FROM private_tournaments pt
       JOIN users u ON u.id = pt.creator_user_id
       WHERE pt.instance_id = ANY($1::text[])`,
      [instanceIds],
    ),
    bracketIds.length
      ? pool.query<{ instance_id: string; state: string; void_reason: string | null; terms: any; winner_user_id: string | null; cycle: any }>(
          `SELECT t.instance_id, t.state, t.void_reason, t.terms, t.winner_user_id, row_to_json(cy) AS cycle
           FROM competition_tournaments t
           LEFT JOIN competition_special_cycles cy ON cy.id = t.cycle_id
           WHERE t.instance_id = ANY($1::text[])`,
          [bracketIds],
        )
      : Promise.resolve({ rows: [] as Array<{ instance_id: string; state: string; void_reason: string | null; terms: any; winner_user_id: string | null; cycle: any }> }),
    bracketIds.length
      ? pool.query<any>(
          `SELECT b.*, u1.username AS name1, u2.username AS name2
           FROM competition_bracket_matches b
           LEFT JOIN users u1 ON u1.id = b.player1_id
           LEFT JOIN users u2 ON u2.id = b.player2_id
           WHERE b.instance_id = ANY($1::text[])
           ORDER BY b.instance_id, b.round, b.position`,
          [bracketIds],
        )
      : Promise.resolve({ rows: [] as any[] }),
    bracketIds.length
      ? pool.query<{ instance_id: string; score: number | null; opponent_score: number | null }>(
          `SELECT DISTINCT ON (r.instance_id) r.instance_id, v.score, op.score AS opponent_score
           FROM competition_authority_runs r
           JOIN competition_authority_sessions s ON s.run_id = r.id AND s.user_id = $2
           JOIN competition_authority_results v ON v.session_id = s.id
           JOIN competition_authority_sessions other ON other.run_id = r.id AND other.user_id <> s.user_id
           LEFT JOIN competition_authority_results op ON op.session_id = other.id
           WHERE r.instance_id = ANY($1::text[])
           ORDER BY r.instance_id, r.created_at DESC`,
          [bracketIds, userId],
        )
      : Promise.resolve({ rows: [] as Array<{ instance_id: string; score: number | null; opponent_score: number | null }> }),
  ]);

  const prizesByInst = new Map<string, Array<{ placement: number; amountMinor: number; currency: string }>>();
  for (const p of prizesRes.rows) {
    const list = prizesByInst.get(p.instance_id) ?? [];
    list.push({ placement: Number(p.placement), amountMinor: Number(p.amount_minor), currency: p.currency });
    prizesByInst.set(p.instance_id, list);
  }

  const participantsByInst = new Map<
    string,
    Array<{
      userId: string;
      seatIndex: number;
      rank: number | null;
      score: number | null;
      prizeWonMinor: number;
      status: string;
    }>
  >();
  for (const p of participantsRes.rows) {
    const list = participantsByInst.get(p.instance_id) ?? [];
    list.push({
      userId: p.user_id,
      seatIndex: Number(p.seat_index),
      rank: p.rank === null ? null : Number(p.rank),
      score: p.score === null ? null : Number(p.score),
      prizeWonMinor: Number(p.prize_won_minor ?? 0),
      status: p.status,
    });
    participantsByInst.set(p.instance_id, list);
  }

  const decisionByInst = new Map<string, string>(decisionsRes.rows.map((d) => [d.instance_id, d.kind]));

  const returnedByInst = new Map<string, Set<string>>();
  for (const r of returnedRes.rows) {
    const set = returnedByInst.get(r.instance_id) ?? new Set<string>();
    set.add(r.user_id);
    returnedByInst.set(r.instance_id, set);
  }

  const privByInst = new Map(privRes.rows.map((p) => [p.instance_id, p]));
  const tournByInst = new Map(tournamentsRes.rows.map((t) => [t.instance_id, t]));

  const bracketsByInst = new Map<string, any[]>();
  for (const b of bracketsRes.rows) {
    const list = bracketsByInst.get(b.instance_id) ?? [];
    list.push(b);
    bracketsByInst.set(b.instance_id, list);
  }
  const lastScoreByInst = new Map(lastScoresRes.rows.map((s) => [s.instance_id, s]));

  const instances = pageRows.map((row) => {
    const parts = participantsByInst.get(row.id) ?? [];
    const returnedUsers = returnedByInst.get(row.id);
    const priv = privByInst.get(row.id);
    const viewerAllowedPrivate = Boolean(
      priv && (priv.creator_user_id === userId || parts.some((p) => p.userId === userId)),
    );
    const privateTournament =
      viewerAllowedPrivate && priv
        ? {
            inviteCode: priv.invite_code,
            title: priv.title,
            hostUsername: priv.host_username,
            expiresAt: new Date(priv.expires_at).toISOString(),
          }
        : undefined;

    let tournament: PlayerTournamentView | undefined;
    if (row.format === 'TOURNAMENT_BRACKET') {
      const root = tournByInst.get(row.id);
      if (root) {
        const bRows = bracketsByInst.get(row.id) ?? [];
        const matches: BracketMatchView[] = bRows.map((b) => ({
          id: b.id,
          round: b.round,
          roundName: roundName(root.terms.capacity as TournamentCapacity, b.round),
          position: b.position,
          players: [b.player1_id, b.player2_id],
          playerNames: [b.name1, b.name2],
          winnerUserId: b.winner_user_id,
          status: b.state,
          attempt: b.attempt,
        }));
        const own = matches.filter((m) => m.players.includes(userId));
        const current = own.find((m) => ['READY', 'ACTIVE', 'WAITING'].includes(m.status)) ?? null;
        const lost = own.some((m) => m.status === 'COMPLETE' && m.winnerUserId !== userId);
        const last = lastScoreByInst.get(row.id);
        const state: PlayerTournamentView['playerState'] = ['VOIDED', 'CANCELLED', 'REFUNDING'].includes(root.state)
          ? 'REFUNDED'
          : root.state === 'SETTLED' && root.winner_user_id === userId
            ? 'CHAMPION'
            : lost
              ? 'ELIMINATED'
              : current?.status === 'ACTIVE'
                ? 'PLAYING'
                : current?.status === 'READY'
                  ? 'READY'
                  : 'WAITING';
        tournament = {
          ...refundNotice(root, own.length > 0),
          product: root.terms.product,
          cycle: root.cycle ? cycleFromRow(root.cycle) : null,
          state: root.state as PlayerTournamentView['state'],
          matches,
          currentMatch: current,
          playerState: state,
          yourScore: displayGameScore(row.game_id, last?.score ?? null, 'receipt'),
          opponentScore: displayGameScore(row.game_id, last?.opponent_score ?? null, 'receipt'),
        };
      }
    }

    const entryFeeMinor = Number(row.entry_fee_minor);
    return {
      id: row.id,
      templateId: row.template_id,
      gameId: row.game_id,
      format: row.format,
      participantCapacity: Number(row.participant_capacity),
      currency: row.currency,
      entryFeeMinor,
      rulesVersion: row.rules_version,
      skillAssessmentVersion: row.skill_assessment_version,
      jurisdiction: row.jurisdiction,
      status: row.status,
      currentParticipants: Number(row.current_participants),
      matchId: row.match_id,
      winnerUserId: row.winner_user_id,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
      prizes: prizesByInst.get(row.id) ?? [],
      ...(tournament ? { tournament } : {}),
      ...(privateTournament ? { privateTournament } : {}),
      resultKind: tournament
        ? row.status === 'SETTLED'
          ? 'WIN'
          : row.status === 'VOIDED'
            ? 'VOID'
            : null
        : decisionByInst.get(row.id) ?? null,
      participants: parts.map((p) => ({
        ...p,
        score: displayGameScore(row.game_id, p.score, 'tournament-history'),
        entryReturned: entryFeeMinor === 0 || Boolean(returnedUsers?.has(p.userId)),
      })),
    };
  });

  const lastRow = pageRows.at(-1);
  const nextCursor = hasMore && lastRow ? encodeHistoryCursor(lastRow.registered_at, lastRow.id) : null;

  return {
    instances,
    pagination: {
      limit,
      hasMore,
      nextCursor,
    },
  };
}

export async function readMyCompetitions(userId: string) {
  const { instances } = await readMyCompetitionsPage(userId, { limit: HISTORY_DEFAULT_PAGE_SIZE });
  return instances;
}

async function readTournamentInstance(id:string,userId?:string):Promise<PlayerTournamentView|undefined>{
  const root=(await pool.query('SELECT t.state,t.void_reason,t.terms,t.winner_user_id,row_to_json(cy) AS cycle FROM competition_tournaments t LEFT JOIN competition_special_cycles cy ON cy.id=t.cycle_id WHERE instance_id=$1',[id])).rows[0];if(!root)return;
  const rows=(await pool.query(`SELECT b.*,u1.username AS name1,u2.username AS name2 FROM competition_bracket_matches b LEFT JOIN users u1 ON u1.id=b.player1_id LEFT JOIN users u2 ON u2.id=b.player2_id WHERE b.instance_id=$1 ORDER BY round,position`,[id])).rows;
  const matches:BracketMatchView[]=rows.map(b=>({id:b.id,round:b.round,roundName:roundName(root.terms.capacity as TournamentCapacity,b.round),position:b.position,players:[b.player1_id,b.player2_id],playerNames:[b.name1,b.name2],winnerUserId:b.winner_user_id,status:b.state,attempt:b.attempt}));
  const own=matches.filter(m=>userId&&m.players.includes(userId));
  const current=own.find(m=>['READY','ACTIVE','WAITING'].includes(m.status))??null;
  const lost=own.some(m=>m.status==='COMPLETE'&&m.winnerUserId!==userId);
  const last=(await pool.query(`SELECT r.game_id,v.score,op.score AS opponent_score FROM competition_authority_runs r JOIN competition_authority_sessions s ON s.run_id=r.id AND s.user_id=$2
    JOIN competition_authority_results v ON v.session_id=s.id JOIN competition_authority_sessions other ON other.run_id=r.id AND other.user_id<>s.user_id
    LEFT JOIN competition_authority_results op ON op.session_id=other.id WHERE r.instance_id=$1 ORDER BY r.created_at DESC LIMIT 1`,[id,userId??null])).rows[0];
  const state:PlayerTournamentView['playerState']=['VOIDED','CANCELLED','REFUNDING'].includes(root.state)?'REFUNDED':root.state==='SETTLED'&&root.winner_user_id===userId?'CHAMPION':lost?'ELIMINATED':current?.status==='ACTIVE'?'PLAYING':current?.status==='READY'?'READY':'WAITING';
  return {...refundNotice(root,own.length>0),product:root.terms.product,cycle:root.cycle?cycleFromRow(root.cycle):null,state:root.state,matches,currentMatch:current,playerState:state,yourScore:displayGameScore(last?.game_id,last?.score??null,'receipt'),opponentScore:displayGameScore(last?.game_id,last?.opponent_score??null,'receipt')};
}
