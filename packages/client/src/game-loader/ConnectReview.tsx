import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TurnMatchEndedPayload } from '@derasarium/shared'
import { findDropRow, findWinningCells } from '@derasarium/games/connect-4/engine'
import { gamePoints, replayPosition } from './connectReplay'
import { ConnectTable } from './ConnectTable'
import './connect-duel.css'

type Side = 1 | 2
type ReviewProps = {
  moves: number[]
  times?: number[]
  red: string
  gold: string
  redMs: number | null
  goldMs: number | null
  winner: Side | null
  reason: string
  timeControl?: string
  actions?: ReactNode
}

function threats(board: number[], side: Side) {
  const result: number[] = []
  for (let col=0; col<7; col++) {
    const row = findDropRow(board,col)
    if (row < 0) continue
    const cell = row*7+col
    board[cell] = side
    if (findWinningCells(board,side)) result.push(col)
    board[cell] = 0
  }
  return result
}

function inspect(moves: number[]) {
  const frames = Array.from({length:moves.length+1}, (_,i) => replayPosition(moves.slice(0,i)))
  const notes = moves.map((col,i) => {
    const { board, active } = frames[i]
    const after = frames[i+1]
    const wins = threats(board,active)
    const risks = threats(board,after.active)
    const allowed = threats(after.board,after.active)
    if (after.winning.length) return {text:'Connected four.', kind:'win'}
    if (wins.length) return {text:'Missed a win in column ' + (wins[0]+1) + '.', kind:'miss', hint:wins[0]}
    if (risks.length === 1 && allowed.length && risks[0] !== col) {
      const alternative = [...board]
      alternative[findDropRow(board,risks[0])*7 + risks[0]] = active
      if (!threats(alternative,after.active).length) return {text:'Column ' + (risks[0]+1) + ' would have blocked the immediate win.', kind:'block', hint:risks[0]}
    }
    if (allowed.length) return {text:'Your opponent can win in column ' + (allowed[0]+1) + '.', kind:'danger'}
    if (threats(after.board,active).length >= 2) return {text:'Double threat. Two winning drops are available.', kind:'fork'}
    return {text:risks.length ? 'Blocked the threat.' : '', kind:'move'}
  })
  return { frames, notes }
}

export function ConnectReview({ moves,times,red,gold,redMs,goldMs,winner,reason,actions,timeControl }:ReviewProps) {
  const {frames,notes} = useMemo(()=>inspect(moves),[moves])
  const [at,seek] = useState(moves.length)
  const [playing,play] = useState(false)
  const [requested,request] = useState(false)
  const [hint,show] = useState<number>()
  const [failed,fail] = useState(false)
  const frame = frames[at]
  const note = notes[at]
  const end = at === moves.length
  const line = frames[moves.length].winning
  const direction = line.length ? ({1:'Horizontal',7:'Vertical',6:'Diagonal',8:'Diagonal'}[line[1]-line[0]]) : undefined
  const count = (kind:string) => notes.filter(n=>n.kind===kind).length
  function jump(i:number) {
    play(false)
    request(false)
    show(undefined)
    seek(i)
  }
  useEffect(()=>{
    if (!playing || end) return
    const timer = window.setTimeout(()=>{seek(at+1); if(at+1===moves.length) play(false)},850)
    return ()=>clearTimeout(timer)
  },[at,end,moves.length,playing])
  useEffect(()=>{
    if (!requested || end) return
    const controller = new AbortController()
    fail(false)
    void import('./connectAI').then(({suggestColumn})=>suggestColumn([...frame.board],frame.active,5,controller.signal))
      .then(col=>{ if (!controller.signal.aborted) show(col) })
      .catch(()=>{ if (!controller.signal.aborted) fail(true) })
    return ()=>controller.abort()
  },[requested,frame,end])
  const average = times?.length ? (times.reduce((total,t)=>total+t,0)/times.length/1000).toFixed(1)+'s' : null
  const sequence = moves.map(c=>c+1).join(' ')
  const result = (winner === null ? 'Draw' : (winner === 1 ? red : gold) + ' wins') + ' · ' + (direction || reason)
  return <ConnectTable {...frame} red={red} gold={gold} redMs={end ? redMs : null} goldMs={end ? goldMs : null}
    animate={playing} hint={hint ?? note?.hint} timeControl={timeControl}
    status={end ? result : 'Move ' + (at+1) + ' · ' + (frame.active===1?'Red':'Gold') + ' to play'}>
    <div className="c4-panel">
      <strong>{result}</strong>
      <span>{at} / {moves.length} moves{average && ' · Average ' + average}</span>
      <div className="c4-row">
        <button disabled={!at} onClick={()=>jump(0)}>First</button>
        <button disabled={!at} onClick={()=>jump(at-1)}>Back</button>
        <button disabled={!moves.length} onClick={()=>{request(false);show(undefined);if(end) seek(0);play(!playing)}}>{playing?'Pause':'Replay'}</button>
        <button disabled={end} onClick={()=>jump(at+1)}>Next</button>
        <button disabled={end} onClick={()=>jump(moves.length)}>Last</button>
      </div>
      <div className="c4-log" aria-label="Select a move to inspect the position before it">
        {moves.map((c,i)=><button key={i} aria-current={i===at?'step':undefined}
          title={notes[i].text || 'Column '+(c+1)} onClick={()=>jump(i)}>{i+1}. {i%2?'G':'R'}{c+1}{notes[i].hint!==undefined?' ?':''}</button>)}
      </div>
      <span>{count('miss')} missed wins · {count('block')} missed blocks · {count('fork')} double threats</span>
      {note && <div>Played column {moves[at]+1}. {note.text}</div>}
      {!end && !playing && <button disabled={requested} onClick={()=>request(true)}>
        {failed?'Analysis unavailable':hint !== undefined?'Suggested column '+(hint+1):requested?'Analyzing…':'Suggest a move'}
      </button>}
      <a href={'data:text/plain;charset=utf-8,' + encodeURIComponent([red+' vs '+gold,result,sequence].join('\n'))} download="connect-4.txt">Export moves</a>
      {actions}
    </div>
  </ConnectTable>
}

export function ConnectReport({ ended, number, waiting }: { ended: TurnMatchEndedPayload; number?: number; waiting?: boolean }) {
  const [index, select] = useState<number>()
  const ref = useRef<HTMLDialogElement>(null)
  const { p1Username, p2Username, connect } = ended.finalState
  if (!connect) return null
  const { games, tournament } = connect
  if (waiting && tournament) return <p>Pair tied · Another Double Duel follows.</p>
  const game = index === undefined ? undefined : games[index]
  const first = game?.starter === 'p1'
  return <div className="c4-panel">
    {tournament && <strong>Double Duel {number} · {p1Username} {gamePoints(games,'p1')} – {gamePoints(games,'p2')} {p2Username}</strong>}
    <span>{ended.winnerSeat ? (ended.winnerSeat==='p1'?p1Username:p2Username)+' wins' : 'Draw'} · {ended.reason}</span>
    <div className="c4-row">{games.map((g,i)=><button key={i} onClick={()=>{select(i); ref.current?.showModal()}}>
      Review game{tournament?' '+(i+1):''} · {g.moves.length} moves
    </button>)}</div>
    <dialog className="c4-dialog" ref={ref} onClose={()=>select(undefined)} aria-label="Connect 4 review" onKeyDown={e=>e.stopPropagation()}>
      <button onClick={()=>ref.current?.close()}>Close review</button>
      {game && <ConnectReview key={index} moves={game.moves} times={game.times} reason={game.reason}
        red={first?p1Username:p2Username} gold={first?p2Username:p1Username}
        redMs={first?game.p1Ms:game.p2Ms} goldMs={first?game.p2Ms:game.p1Ms}
        winner={!game.winner?null:game.winner===game.starter?1:2}/>}
    </dialog>
  </div>
}
