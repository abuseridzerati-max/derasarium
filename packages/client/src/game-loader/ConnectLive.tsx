import { useEffect, useState } from 'react'
import type { TurnBasedPvpMatchProps } from './TurnBasedPvpMatch'
import { ConnectTable } from './ConnectTable'
import { gamePoints, replayPosition } from './connectReplay'
import './connect-duel.css'

export function ConnectLive({ match,state,ended,error,locked,onSendMove,onResign,onSync }: TurnBasedPvpMatchProps) {
  const id = match.matchId
  const result = ended?.matchId === id ? ended : null
  const frame = result?.finalState ?? (state?.matchId === id ? state : null)
  const duel = frame?.connect
  const [confirm, ask] = useState(false)
  const [tick, update] = useState<{frame:typeof frame; ms:number}>()
  const finished = Boolean(frame?.ended || result || locked)
  useEffect(()=>{
    if (finished) return
    const sync = () => { if (!document.hidden) onSync(id) }
    sync()
    document.addEventListener('visibilitychange',sync)
    return ()=>document.removeEventListener('visibilitychange',sync)
  },[id,finished,onSync])
  useEffect(()=>{
    if (!frame || finished) return
    const start = performance.now()
    const timer = window.setInterval(()=>update({frame,ms:performance.now()-start}),100)
    return ()=>clearInterval(timer)
  },[frame,finished])
  if (!frame || !duel) return <div className="c4-live" role="status">Connecting to the board…</div>
  const elapsed = tick?.frame===frame ? tick.ms : 0
  const remaining = duel.transitionMs - elapsed
  const previous = remaining > 0 ? duel.games[0] : undefined
  const starter = previous?.starter ?? duel.starter
  const redFirst = starter==='p1'
  const mine = frame.yourSeat===starter
  const turn = frame.activeTurn===frame.yourSeat
  const moves = previous?.moves ?? duel.moves
  const position = replayPosition(moves)
  const elapsedTurn = Math.max(0,elapsed-duel.graceMs)
  const p1 = previous?.p1Ms ?? Math.max(0,frame.p1ClockMs-(frame.activeTurn==='p1'?elapsedTurn:0))
  const p2 = previous?.p2Ms ?? Math.max(0,frame.p2ClockMs-(frame.activeTurn==='p2'?elapsedTurn:0))
  const winner = result ? result.winnerSeat : previous?.winner
  const outcome = winner===undefined ? undefined : !winner?'draw':winner===frame.yourSeat?'win':'loss'
  const game = starter==='p1'?1:2
  const status = remaining > 0 && !previous && !finished ? 'New pair in '+Math.ceil(remaining/1000)+'s' : previous && !finished ? 'Colors switch in '+Math.ceil(remaining/1000)+'s' :
    finished ? (result?.reason==='draw' && duel.tournament ? 'Pair tied · Replay' : result?.reason ?? 'Finished') :
    (turn ? 'Your turn' : 'Opponent’s turn') + ' · ' + (mine?'You are Red':'You are Gold')
  return <div className="c4-live">
    <ConnectTable {...position} bottom={mine?1:2}
      red={redFirst?frame.p1Username:frame.p2Username} gold={redFirst?frame.p2Username:frame.p1Username}
      redMs={redFirst?p1:p2} goldMs={redFirst?p2:p1}
      status={status} result={outcome}
      timeControl={duel.tournament?'Game '+game+'/2':duel.initialMs/1000+'s +'+duel.incrementMs}
      onDrop={remaining <= 0 && turn && !confirm && !finished ? col=>onSendMove(id,{col,ply:duel.revision}) : undefined}>
      <div className="c4-panel">
        {duel.tournament && <>
          <strong>Double Duel · Game {game} of 2</strong>
          <div>{frame.p1Username} {gamePoints(duel.games,'p1')} – {gamePoints(duel.games,'p2')} {frame.p2Username}</div>
          {previous && <span>{previous.winner ? (previous.winner==='p1'?frame.p1Username:frame.p2Username)+' wins game 1' : 'Game 1 drawn'} · {previous.reason}</span>}
          <span>60s per player · One start each · Tied pairs replay</span>
        </>}
        <span>Moves · {moves.length}</span>
        <div className="c4-log">{moves.map((col,i)=><span key={i}>{i+1}. {i%2?'G':'R'}{col+1}</span>)}</div>
        {!finished && error?.matchId===id && <span role="alert">{error.message}</span>}
        {!finished && (confirm ? <>
          <strong>{duel.tournament?'Forfeit the entire Double Duel?':'Resign this game?'}</strong>
          <div className="c4-row"><button onClick={()=>onResign(id)}>Confirm resignation</button><button onClick={()=>ask(false)}>Cancel</button></div>
        </> : <button onClick={()=>ask(true)}>{duel.tournament?'Resign duel':'Resign'}</button>)}
      </div>
    </ConnectTable>
  </div>
}
