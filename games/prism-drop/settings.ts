export interface PrismDropSettings {
  steady: boolean
  music: boolean
  sfx: boolean
  haptics: boolean
  reducedMotion: boolean
  swipe: boolean
  leftHanded: boolean
}

const STORAGE_KEY = 'derasarium.prism-drop.settings'
const DEFAULTS: PrismDropSettings = {
  steady: false,
  music: false,
  sfx: true,
  haptics: false,
  reducedMotion: false,
  swipe: false,
  leftHanded: false,
}

export function getPrismDropSettings(): PrismDropSettings {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<PrismDropSettings> | null
    const settings = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS) as (keyof PrismDropSettings)[]) {
      if (typeof stored?.[key] === 'boolean') settings[key] = stored[key]
    }
    return settings
  } catch {
    return { ...DEFAULTS }
  }
}

export function savePrismDropSettings(settings: PrismDropSettings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Keep the current controls usable when storage is unavailable.
  }
}
