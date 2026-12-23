import { VIRTUAL_VIEWPORT } from '@derasarium/shared'
import { PrismDropControls, type PrismCommand } from './input'
import { getPrismDropSettings, savePrismDropSettings, type PrismDropSettings } from './settings'

const KEY_COMMANDS: Partial<Record<string, PrismCommand>> = {
  ArrowLeft: 'moveLeft', KeyA: 'moveLeft',
  ArrowRight: 'moveRight', KeyD: 'moveRight',
  ArrowDown: 'softDrop', KeyS: 'softDrop',
  ArrowUp: 'rotateCw', KeyW: 'rotateCw', KeyX: 'rotateCw',
  KeyZ: 'rotateCcw', Space: 'hardDrop',
  KeyC: 'holdPiece', ShiftLeft: 'holdPiece', ShiftRight: 'holdPiece',
}

const BUTTONS = [
  [
    ['moveLeft', '←', 'Move left'],
    ['softDrop', '↓', 'Soft drop'],
    ['moveRight', '→', 'Move right'],
  ],
  [
    ['rotateCcw', '↶', 'Rotate counterclockwise'],
    ['rotateCw', '↷', 'Rotate clockwise'],
    ['holdPiece', 'Hold', 'Hold piece'],
    ['hardDrop', 'Drop', 'Hard drop'],
  ],
] as const

const SETTINGS = [
  ['steady', 'Slower held movement'],
  ['sfx', 'Sound effects'],
  ['music', 'Music'],
  ['haptics', 'Vibration'],
  ['reducedMotion', 'Reduce motion'],
  ['swipe', 'Swipe on the board'],
  ['leftHanded', 'Left-handed layout'],
] as const

export function resizePrismCanvas(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect?.()
  const width = rect?.width || VIRTUAL_VIEWPORT.width
  const height = rect?.height || VIRTUAL_VIEWPORT.height
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const pixelsWide = Math.max(1, Math.round(width * ratio))
  const pixelsTall = Math.max(1, Math.round(height * ratio))
  if (canvas.width !== pixelsWide || canvas.height !== pixelsTall) {
    canvas.width = pixelsWide
    canvas.height = pixelsTall
  }
}

interface ControlOptions {
  host: HTMLElement
  canvas: HTMLCanvasElement
  controls: PrismDropControls
  onSettings: (settings: PrismDropSettings) => void
  onGesture: () => void
  onPause?: () => void
}

export function mountPrismControls({ host, canvas, controls, onSettings, onGesture, onPause }: ControlOptions) {
  const dock = document.createElement('div')
  dock.className = 'prism-controls'
  const buttons = document.createElement('div')
  buttons.className = 'prism-controls__buttons'
  buttons.setAttribute?.('role', 'group')
  buttons.setAttribute?.('aria-label', 'Prism Drop controls')
  const inputButtons: HTMLButtonElement[] = []
  const pointers = new Map<number, HTMLButtonElement>()
  const swipes = new Map<number, { x: number; y: number }>()
  const settings = getPrismDropSettings()
  let enabled = false

  const focusCanvas = () => canvas.focus?.({ preventScroll: true })
  const capture = (element: HTMLElement, event: PointerEvent) => {
    try {
      element.setPointerCapture?.(event.pointerId)
    } catch {
      // Global release handlers cover pointers that cannot be captured.
    }
  }
  const release = (event: PointerEvent) => {
    const button = pointers.get(event.pointerId)
    pointers.delete(event.pointerId)
    swipes.delete(event.pointerId)
    controls.release(`pointer:${event.pointerId}`)
    if (button && ![...pointers.values()].includes(button)) button.classList?.remove('is-pressed')
  }
  const clear = () => {
    for (const button of pointers.values()) button.classList?.remove('is-pressed')
    pointers.clear()
    swipes.clear()
    controls.clear()
  }

  for (const group of BUTTONS) {
    const cluster = document.createElement('div')
    cluster.className = 'prism-controls__cluster'
    for (const [command, label, name] of group) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `prism-control${command === 'hardDrop' ? ' prism-control--drop' : ''}`
      button.textContent = label
      button.title = name
      button.setAttribute?.('aria-label', name)
      button.disabled = true
      button.addEventListener('pointerdown', event => {
        if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return
        event.preventDefault()
        focusCanvas()
        onGesture()
        capture(button, event)
        pointers.set(event.pointerId, button)
        button.classList?.add('is-pressed')
        controls.press(`pointer:${event.pointerId}`, command)
      })
      button.addEventListener('lostpointercapture', release)
      button.addEventListener('click', event => {
        if (!enabled || event.detail !== 0) return
        onGesture()
        controls.tap(command)
      })
      inputButtons.push(button)
      cluster.appendChild(button)
    }
    buttons.appendChild(cluster)
  }
  dock.appendChild(buttons)

  const tools = document.createElement('div')
  tools.className = 'prism-controls__tools'
  const help = document.createElement('span')
  help.className = 'prism-controls__keyboard'
  help.textContent = '← → Move · ↓ Soft drop · Z / X Rotate · C Hold · Space Drop'
  tools.appendChild(help)
  const pause = onPause ? document.createElement('button') : null
  if (pause) {
    pause.type = 'button'
    pause.className = 'prism-control'
    pause.textContent = 'Pause'
    pause.disabled = true
    pause.addEventListener('click', onPause!)
    tools.appendChild(pause)
  }
  const options = document.createElement('details')
  options.className = 'prism-settings'
  const summary = document.createElement('summary')
  summary.className = 'prism-control'
  summary.textContent = 'Settings'
  options.appendChild(summary)
  options.addEventListener('toggle', () => {
    if (!options.open && enabled && options.contains(document.activeElement)) focusCanvas()
    else clear()
  })
  const panel = document.createElement('div')
  panel.className = 'prism-settings__panel'
  const swipeHelp = document.createElement('p')
  swipeHelp.textContent = 'Swipe left or right to move, up to rotate, and down to drop.'
  const publishSettings = () => {
    controls.steady = settings.steady
    dock.classList?.toggle('prism-controls--left-handed', settings.leftHanded)
    swipeHelp.hidden = !settings.swipe
    onSettings({ ...settings })
  }
  for (const [key, title] of SETTINGS) {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = settings[key]
    input.addEventListener('change', () => {
      clear()
      settings[key] = input.checked
      savePrismDropSettings(settings)
      publishSettings()
      onGesture()
    })
    label.appendChild(input)
    const text = document.createElement('span')
    text.textContent = title
    label.appendChild(text)
    panel.appendChild(label)
  }
  panel.appendChild(swipeHelp)
  options.appendChild(panel)
  tools.appendChild(options)
  dock.appendChild(tools)
  host.appendChild(dock)
  publishSettings()

  const keyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return
    if (event.code === 'Escape' && options.open) {
      options.open = false
      summary.focus?.()
      return
    }
    if (event.target !== canvas && event.target !== document.body) return
    if (onPause && (event.code === 'Escape' || event.code === 'KeyP')) {
      if (!event.repeat) {
        event.preventDefault()
        onPause()
      }
      return
    }
    const command = KEY_COMMANDS[event.code]
    if (!enabled || !command) return
    event.preventDefault()
    if (!event.repeat) {
      onGesture()
      controls.press(`key:${event.code}`, command)
    }
  }
  const keyUp = (event: KeyboardEvent) => controls.release(`key:${event.code}`)
  const canvasDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    focusCanvas()
    onGesture()
    if (!enabled || !settings.swipe || event.pointerType === 'mouse') return
    event.preventDefault()
    capture(canvas, event)
    swipes.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  const canvasMove = (event: PointerEvent) => {
    const start = swipes.get(event.pointerId)
    if (!enabled || !start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return
    swipes.delete(event.pointerId)
    controls.tap(Math.abs(dx) > Math.abs(dy)
      ? (dx > 0 ? 'moveRight' : 'moveLeft')
      : (dy > 0 ? 'hardDrop' : 'rotateCw'))
  }
  const hidden = () => { if (document.hidden) clear() }
  const dismissOptions = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && !options.contains(event.relatedTarget)) options.open = false
  }
  const outside = (event: PointerEvent) => {
    if (options.open && event.target instanceof Node && !options.contains(event.target)) options.open = false
  }

  canvas.tabIndex = 0
  canvas.addEventListener('pointerdown', canvasDown)
  canvas.addEventListener('pointermove', canvasMove)
  canvas.addEventListener('lostpointercapture', release)
  canvas.addEventListener('blur', clear)
  options.addEventListener('focusout', dismissOptions)
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
  window.addEventListener('keydown', keyDown)
  window.addEventListener('keyup', keyUp)
  window.addEventListener('blur', clear)
  document.addEventListener('visibilitychange', hidden)

  return {
    focusCanvas,
    clear,
    setEnabled(value: boolean) {
      enabled = value
      for (const button of inputButtons) button.disabled = !value
      if (pause) pause.disabled = !value
      if (!value) clear()
    },
    destroy() {
      clear()
      canvas.removeEventListener('pointerdown', canvasDown)
      canvas.removeEventListener('pointermove', canvasMove)
      canvas.removeEventListener('lostpointercapture', release)
      canvas.removeEventListener('blur', clear)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', clear)
      document.removeEventListener('visibilitychange', hidden)
      dock.remove()
    },
  }
}
