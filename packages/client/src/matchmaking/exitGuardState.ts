export const EXIT_CONFIRM_TIMEOUT_MS = 4000

export function requiresExitConfirmation({
  isActive,
  stakeMinor,
}: {
  isActive: boolean
  stakeMinor: number
}): boolean {
  return Boolean(isActive && stakeMinor > 0)
}

export function nextExitGuardStep({
  armed,
  requiresConfirm,
}: {
  armed: boolean
  requiresConfirm: boolean
}): 'arm' | 'exit' {
  if (!requiresConfirm) return 'exit'
  return armed ? 'exit' : 'arm'
}
