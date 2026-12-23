import type { PenaltyClashStatePayload as State, PenaltyClashKickRecord as Kick } from '@derasarium/shared'
import { Stadium } from './scene'
import { StadiumAudio } from './audio'
import { clamp } from './constants'
import { sampleShotPosition, evaluateShootoutStatus } from './rules'
import type { Action, Training } from './engine'
const codes = ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyC']
const zones = ['↖', '↑', '↗', '←', '●', '→', '↙', '↓', '↘']
const zone = (i: number) => ({ x: ((i % 3) - 1) * 0.83, y: 0.84 - Math.floor(i / 3) * 0.35 })
type Point = { x: number; y: number }
type Send = (a: Action, x: number, y: number) => void
function outcome(k: Kick) {
  return k.timedOut
    ? 'Time expired'
    : (k.highlightTag ??
        {
          goal: 'Goal!',
          saved: 'Saved',
          fingertip_save: 'Fingertip save',
          wide: 'Wide',
          post: 'Post',
          crossbar: 'Crossbar',
        }[k.outcome])
}
function stakes(s: State) {
  const a = s.shooterSeat === s.yourSeat ? s.you : s.opponent,
    b = a === s.you ? s.opponent : s.you
  const check = (goal: number) =>
    evaluateShootoutStatus({
      p1Kicks: a.kicksTaken + 1,
      p2Kicks: b.kicksTaken,
      p1Goals: a.goals + goal,
      p2Goals: b.goals,
      regulationKicks: s.regulationKicks,
    })
  if (check(0).winner === 'p2') return a === s.you ? 'Must score' : 'Save to win'
  if (check(1).winner === 'p1') return a === s.you ? 'Score to win' : 'Must save'
  return s.suddenDeath ? 'Sudden death' : ''
}
export function arena(
  host: HTMLElement,
  send: Send,
  mode?: Training,
  pause?: () => void,
  forfeit?: () => void,
) {
  const root = document.createElement('div')
  root.className = 'pc'
  root.innerHTML = `
 <div class="pc-score"><div><b></b><span></span></div><strong></strong><div><b></b><span></span></div></div>
 <div class="pc-field"><div class="pc-world"></div><div class="pc-badge"></div><div class="pc-out" aria-live="polite"></div></div>
 <div class="pc-deck"><div class="pc-line"><button data-settings aria-label="Match settings">⚙</button><div><b></b><small></small></div><button data-leave></button></div>
 <div class="pc-input"><div class="pc-shot"><div class="pc-bar"><i></i></div><button data-fire>Hold for power</button></div>
 <div class="pc-keep"><label>Stance<input aria-label="Goalkeeper stance" type="range" min="-65" max="65" value="0"></label><div class="pc-grid">${zones.map((z, i) => '<button aria-label="Dive ' + ['high', 'middle', 'low'][Math.floor(i / 3)] + ' ' + ['left', 'center', 'right'][i % 3] + '">' + z + '</button>').join('')}</div></div>
 <button data-skip>Skip replay</button></div></div>
 <section class="pc-options" hidden><strong>Match settings</strong>
 <label>Crowd<input type="range" min="0" max="100" value="35"></label><label>Effects<input type="range" min="0" max="100" value="65"></label>
 <label>Mute<input type="checkbox"></label><label>Vibration<input type="checkbox"></label><label>Left-handed<input type="checkbox"></label><label>Reduced motion<input type="checkbox"></label><button>Done</button></section>
 <div class="pc-pause" hidden><button>Resume</button></div>`
  host.appendChild(root)
  const el = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!
  const field = el('.pc-world'),
    stadium = new Stadium(field),
    audio = new StadiumAudio()
  const fire = el('button[data-fire]'),
    leave = el('[data-leave]'),
    slider = el<HTMLInputElement>('.pc-keep input'),
    bar = el('.pc-bar'),
    skip = el('[data-skip]')
  const settings = el('.pc-options'),
    inputs = Array.from(settings.querySelectorAll('input'))
  const [crowd, fx, mute, vibrate, left, motion] = inputs
  motion.checked = matchMedia('(prefers-reduced-motion: reduce)').matches
  try {
    const prefs = JSON.parse(localStorage.getItem('pc-prefs-v1') || 'null')
    if (Array.isArray(prefs))
      inputs.forEach((v, i) => {
        if (i < 2) v.value = String(prefs[i])
        else v.checked = !!prefs[i]
      })
  } catch {}
  function apply() {
    audio.volume(mute.checked ? 0 : +crowd.value / 100, mute.checked ? 0 : +fx.value / 100)
    root.classList.toggle('pc-left', left.checked)
  }
  apply()
  settings.oninput = () => {
    apply()
    try {
      localStorage.setItem('pc-prefs-v1', JSON.stringify(inputs.map((v, i) => (i < 2 ? v.value : v.checked))))
    } catch {}
  }
  el('[data-settings]').onclick = () => {
    settings.hidden = !settings.hidden
  }
  el('.pc-options button').onclick = () => {
    settings.hidden = true
  }
  let confirm = 0
  leave.textContent = mode ? 'Pause' : 'Forfeit'
  leave.onclick = () => {
    if (pause) {
      pause()
      return
    }
    if (performance.now() < confirm) {
      forfeit?.()
      return
    }
    confirm = performance.now() + 3500
    leave.textContent = 'Confirm?'
  }
  el('.pc-pause button').onclick = () => pause?.()
  const ac = new AbortController(),
    opts = { signal: ac.signal }
  let s: State | undefined,
    key = -1,
    phase = '',
    aim = { x: 0, y: 0.48 },
    stance = 0,
    lastSent = -Infinity,
    stage = 0,
    start = 0,
    release = 0,
    power = 0,
    locked = false
  let dive: Point | null = null,
    diveAt = 0,
    drag: { p: Point | null; id: number; x: number; y: number } | null = null
  let paused = false,
    prev = performance.now(),
    received = 0,
    prior: State['ball'],
    lastSample: State['ball'],
    sampleAt = 0
  const keys = new Set<string>()
  const saved = new Set<string>()
  const active = () => !!s && !paused && !locked && !s.winnerSeat
  const shooting = () => s?.shooterSeat === s?.yourSeat
  const keeper = () =>
    active() && !shooting() && !dive && !s?.yourDiveLocked && (phase === 'aiming' || phase === 'flight')
  const pulse = () => {
    if (vibrate.checked) navigator.vibrate?.(24)
  }
  const now = () => (s ? s.serverTimeMs + (mode ? 0 : performance.now() - received) : 0)
  const press = () => {
    if (!active() || !shooting() || phase !== 'aiming') return
    if (stage === 1) {
      up()
      return
    }
    if (stage === 0) {
      stage = 1
      start = now()
      send('charge', aim.x, aim.y)
    } else if (stage === 2) {
      stage = 3
      send('strike', aim.x, aim.y)
      pulse()
    }
  }
  const up = () => {
    if (active() && shooting() && phase === 'aiming' && stage === 1) {
      stage = 2
      release = now()
      power = clamp((release - start) / 1100, 0.15, 1)
      send('release', aim.x, aim.y)
      audio.play('step')
    }
  }
  const save = (p: Point) => {
    if (keeper()) {
      dive = p
      diveAt = now()
      send('dive', p.x, p.y)
      pulse()
    }
  }
  const clear = () => {
    drag = null
    keys.clear()
  }
  root.addEventListener('pointerdown', () => audio.unlock(), { capture: true, signal: ac.signal })
  fire.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return
    e.preventDefault()
    fire.setPointerCapture(e.pointerId)
    press()
  }
  fire.onpointerup = up
  fire.onpointercancel = () => {
    clear()
    up()
  }
  fire.onlostpointercapture = up
  fire.onclick = (e) => {
    if (e.detail === 0) {
      press()
      up()
    }
  }
  field.onpointerdown = (e) => {
    if (!active() || e.button || !e.isPrimary) return
    const p = stadium.point(e.clientX, e.clientY)
    drag = { p, id: e.pointerId, x: e.clientX, y: e.clientY }
    field.setPointerCapture(e.pointerId)
    if (shooting() && phase === 'aiming' && stage < 2 && p) aim = p
  }
  field.onpointermove = (e) => {
    if (!active() || !shooting() || phase !== 'aiming' || stage >= 2 || drag?.id !== e.pointerId) return
    const p = stadium.point(e.clientX, e.clientY - (e.pointerType === 'touch' ? 28 : 0))
    if (p) aim = p
  }
  field.onpointercancel = clear
  field.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y,
      p = drag.p
    drag = null
    if (keeper()) {
      if (Math.hypot(dx, dy) > 30) save({ x: clamp(dx / 75, -1, 1), y: clamp(0.45 - dy / 120, 0, 1) })
      else if (p) save(p)
    }
  }
  slider.oninput = () => {
    if (keeper() && phase === 'aiming') stance = Number(slider.value) / 100
  }
  root.querySelectorAll<HTMLButtonElement>('.pc-grid button').forEach((b, i) => {
    b.onpointerdown = (e) => {
      e.preventDefault()
      save(zone(i))
    }
    b.onclick = () => save(zone(i))
  })
  skip.onclick = () => {
    if (!paused && !locked && phase === 'replay') send('skip', 0, 0)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        paused ||
        locked ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,select,textarea,a,button:not([data-fire])'))
      )
        return
      const i = codes.indexOf(e.code)
      if (i < 0 && !['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space', 'Enter'].includes(e.code))
        return
      e.preventDefault()
      if (e.repeat) return
      audio.unlock()
      keys.add(e.code)
      if (e.code === 'Space' || e.code === 'Enter') {
        if (phase === 'replay') skip.click()
        else press()
      } else if (keeper() && i >= 0) save(zone(i))
    },
    opts,
  )
  window.addEventListener(
    'keyup',
    (e) => {
      if (keys.delete(e.code) && (e.code === 'Space' || e.code === 'Enter')) up()
    },
    opts,
  )
  window.addEventListener(
    'blur',
    () => {
      clear()
      if (mode && !paused) pause?.()
      else up()
    },
    opts,
  )
  function label(sel: string, v: string) {
    const n = el(sel)
    if (n.textContent !== v) n.textContent = v
  }
  function draw(state: State, blocked = false) {
    const time = performance.now(),
      dt = Math.min(50, time - prev) / 1000
    prev = time
    if (state !== s || mode) received = time
    s = state
    locked = blocked
    if (key !== s.kickIndex) {
      key = s.kickIndex
      aim = { x: 0, y: 0.48 }
      stage = 0
      power = 0
      dive = null
      clear()
      stance = s.keeperStanceX
      lastSent = -Infinity
      prior = lastSample = undefined
    }
    if (s.lockedAim) aim = s.lockedAim
    if (!mode && s.phase === 'aiming' && shooting() && s.chargeAtMs != null && stage === 0) {
      start = s.chargeAtMs
      stage = 1
      if (s.releaseAtMs != null) {
        stage = 2
        release = s.releaseAtMs
        power = clamp((release - start) / 1100, 0.15, 1)
      }
    }
    const k = s.lastKick,
      me = shooting(),
      clock = now(),
      elapsed = clock - s.phaseStartedAtMs
    const sec = Math.max(0, Math.ceil((s.phaseDeadlineMs - clock) / 1000))
    const drill = mode === 'Shooting' || mode === 'Goalkeeping' || mode === 'Tutorial'
    const stake = drill || !['aiming', 'flight'].includes(s.phase) ? '' : stakes(s)
    if (phase !== s.phase && phase === 'aiming' && mode === 'Tutorial') settings.hidden = true
    if (phase !== s.phase) {
      phase = s.phase
      clear()
      if (phase === 'ended' && mode) audio.dispose()
      if (phase === 'aiming') {
        audio.play(stake ? 'tension' : 'normal')
        audio.play('whistle')
      }
      if (phase === 'flight') audio.play('kick')
      if (phase === 'result' && k) {
        if (k.outcome.includes('save')) saved.add(k.shooter + ':' + k.roundNumber)
        if (k.trajectory.timingGrade === 'perfect' && me) audio.play('perfect')
        audio.play(
          k.scored
            ? 'goal'
            : k.outcome.includes('save')
              ? 'save'
              : ['post', 'crossbar'].includes(k.outcome)
                ? 'post'
                : 'miss',
        )
        if (mode !== 'Tutorial' && s.winnerSeat === s.yourSeat) audio.play('win')
        pulse()
      }
    }
    const direction = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b))
    if (active() && phase === 'aiming') {
      const dx = direction('ArrowRight', 'ArrowLeft')
      if (me && stage < 2) {
        aim.x = clamp(aim.x + (dx + direction('KeyD', 'KeyA')) * dt * 1.6, -1, 1)
        aim.y = clamp(aim.y + (direction('ArrowUp', 'ArrowDown') + direction('KeyW', 'KeyS')) * dt, 0, 1)
      } else if (keeper()) {
        stance = clamp(stance + dx * dt * 1.4, -0.65, 0.65)
        slider.value = String(Math.round(stance * 100))
        if (Math.abs(stance - s.keeperStanceX) > 0.003 && time - lastSent > 92) {
          send('stance', stance, 0)
          lastSent = time
        }
      }
    }
    if (stage === 1) power = clamp((clock - start) / 1100, 0.15, 1)
    const run =
      !me && s.releaseAtMs != null
        ? clamp((clock - s.releaseAtMs) / 600, 0, 1)
        : stage >= 2
          ? clamp((clock - release) / 600, 0, 1)
          : 0
    const replay =
      phase === 'replay' ? clamp(elapsed / Math.max(1, s.phaseDeadlineMs - s.phaseStartedAtMs), 0, 1) : 0
    const record = ['result', 'replay', 'ended'].includes(phase) ? k : null
    let ball = phase === 'flight' ? (s.ball ?? null) : null
    if (ball && !mode) {
      if (lastSample !== ball) {
        prior = lastSample
        lastSample = ball
        sampleAt = time
      }
      if (prior) {
        const a = clamp((time - sampleAt) / 36, 0, 1)
        ball = {
          x: prior.x + (ball.x - prior.x) * a,
          y: prior.y + (ball.y - prior.y) * a,
          t: prior.t + (ball.t - prior.t) * a,
        }
      }
    }
    if (record && !record.timedOut)
      ball = sampleShotPosition(record.trajectory, phase === 'replay' ? Math.min(1, replay * 1.14) : 1)
    let reach =
      dive && phase === 'flight'
        ? { ...dive, t: clamp((clock - Math.max(diveAt, s.phaseStartedAtMs)) / 350, 0, 1) }
        : null
    if (phase === 'flight' && s.keeperMotion) reach = s.keeperMotion
    if (record && !record.timedOut)
      reach = {
        x: record.diveReachX,
        y: record.diveReachY,
        t:
          phase === 'replay'
            ? clamp(
                ((ball?.t ?? 0) * record.trajectory.flightMs - record.diveElapsedMs) /
                  Math.max(1, Math.min(350, record.trajectory.flightMs - record.diveElapsedMs)),
                0,
                1,
              )
            : 1,
      }
    stadium.draw({
      phase,
      keeper: !me,
      stance: record?.keeperStartX ?? (!me && phase === 'aiming' ? stance : s.keeperStanceX),
      aim: me && phase === 'aiming' ? aim : null,
      power,
      run,
      ball,
      dive: reach,
      record,
      replay,
      reduced: motion.checked,
      won: s.winnerSeat === s.yourSeat,
      home: s.shooterSeat === 'p1',
    })
    for (const [i, p] of [s.you, s.opponent].entries()) {
      const sel = '.pc-score div:' + (i ? 'last' : 'first') + '-child '
      label(sel + 'b', p.username)
      const name = el(sel + 'b')
      if (name.dataset.badge !== p.username.slice(0, 1).toUpperCase())
        name.dataset.badge = p.username.slice(0, 1).toUpperCase()
      label(
        sel + 'span',
        p.results
          .slice(-7)
          .map((r, j) =>
            r === 'goal'
              ? '●'
              : saved.has(p.seat + ':' + (Math.max(0, p.results.length - 7) + j + 1))
                ? '◆'
                : '×',
          )
          .join(' ') + ' ○'.repeat(Math.max(0, s.regulationKicks - p.kicksTaken)),
      )
    }
    label('.pc-score strong', s.you.goals + ' – ' + s.opponent.goals)
    label(
      '.pc-badge',
      (stake || mode || 'Penalty Clash') +
        '  ·  ' +
        (s.suddenDeath
          ? 'SD ' + (s.roundNumber - s.regulationKicks)
          : 'Round ' + s.roundNumber + '/' + s.regulationKicks),
    )
    label(
      '.pc-out',
      phase === 'countdown'
        ? String(sec)
        : phase === 'replay'
          ? 'Replay'
          : phase === 'result' && k
            ? outcome(k)
            : phase === 'ended'
              ? mode === 'Tutorial'
                ? 'Training complete'
                : s.winnerSeat === s.yourSeat
                  ? 'Victory'
                  : 'Full time'
              : '',
    )
    label(
      '.pc-line b',
      phase === 'aiming'
        ? (me ? 'Your kick' : 'Your save') + '  ·  ' + sec + 's'
        : phase === 'result' && k
          ? k.timedOut
            ? 'Missed kick'
            : k.trajectory.timingGrade + ' timing · ' + Math.round(k.trajectory.power * 100) + '% power'
          : phase === 'flight'
            ? me
              ? 'Shot away'
              : 'Dive now'
            : phase === 'replay'
              ? 'Slow motion'
              : 'Penalty Clash',
    )
    label(
      '.pc-line small',
      phase === 'aiming'
        ? me
          ? stage === 2
            ? mode === 'Tutorial'
              ? '3 · Press again when the bar reaches gold'
              : 'Tap at the gold mark · Space'
            : stage === 1
              ? mode === 'Tutorial'
                ? '2 · Release to start your run'
                : power > 0.88
                  ? 'Driven · High risk'
                  : power < 0.53
                    ? 'Placement · More control'
                    : 'Release to start your run'
              : mode === 'Tutorial'
                ? '1 · Tap the goal, then hold for power'
                : 'Tap the goal or aim with arrows · Hold Space'
          : s.yourDiveLocked || dive
            ? 'Dive committed'
            : mode === 'Tutorial'
              ? '4 · Move with arrows. Tap or swipe to dive.'
              : '← → position · Tap or swipe to dive · QWE / ASD / ZXC'
        : phase === 'result' && k && !k.timedOut
          ? k.trajectory.timingGrade === 'perfect'
            ? 'Clean contact'
            : k.trajectory.timingOffset < 0
              ? 'Early contact'
              : 'Late contact'
          : '',
    )
    el('.pc-shot').hidden = !(me && phase === 'aiming')
    el('.pc-keep').hidden = me || !keeper()
    skip.hidden = phase !== 'replay' || s.replaySkippedByYou
    leave.hidden = !!s.winnerSeat
    if (!mode && confirm && time > confirm) {
      confirm = 0
      leave.textContent = 'Forfeit'
    }
    if (me && phase === 'aiming') {
      label(
        '[data-fire]',
        stage === 0
          ? 'Hold for power'
          : stage === 1
            ? 'Release · ' + Math.round(power * 100) + '%'
            : stage === 2
              ? clock - release < 544
                ? 'Wait for gold'
                : clock - release < 656
                  ? 'Strike now'
                  : 'Strike · Late'
              : 'Shot locked',
      )
      bar.classList.toggle('pc-timing', stage >= 2)
      el('.pc-bar i').style.width = (stage >= 2 ? clamp((clock - release) / 1000, 0, 1) : power) * 100 + '%'
    }
  }
  return {
    draw,
    pause(value: boolean) {
      paused = value
      clear()
      el('.pc-pause').hidden = !value
      if (value) audio.volume(0, 0)
      else apply()
    },
    destroy() {
      ac.abort()
      audio.dispose()
      stadium.dispose()
      root.remove()
    },
  }
}
