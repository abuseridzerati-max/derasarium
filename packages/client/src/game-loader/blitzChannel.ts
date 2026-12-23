// A player thinking between moves still needs to prove connection health
// during an opponent's reconnect grace. Only moves need reliable delivery.
export function blitzChannel(moves: Record<string, boolean>, age: number, hidden: boolean) {
  if (age > 400) return 'skip'
  return !hidden && Object.values(moves).some(Boolean) ? 'move' : 'heartbeat'
}
