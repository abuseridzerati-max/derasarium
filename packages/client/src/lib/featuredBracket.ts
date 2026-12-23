import { GAME_MANIFESTS, type CompetitionTemplate } from '@derasarium/shared'
import type { CatalogRoom } from './competitionPresentation'

export type HomeCatalog = {
  playerMode: string
  joiningAvailable: boolean
  templates: Pick<CompetitionTemplate, 'id' | 'currency' | 'gameId' | 'enabled' | 'tournament'>[]
  rooms: Pick<CatalogRoom, 'templateId' | 'currency' | 'currentParticipants' | 'participantCapacity' | 'status' | 'viewerJoined'>[]
}

// Show only an actual public Coins bracket with players and space left.
// The hub remains responsible for eligibility, terms and entry confirmation.
export function featuredBracket(catalog: HomeCatalog) {
  if (catalog.playerMode !== 'coins' || catalog.joiningAvailable !== true ||
    !Array.isArray(catalog.rooms) || !Array.isArray(catalog.templates)) return
  const templates = new Map(catalog.templates.filter(t => t.enabled && t.currency === 'COINS' &&
    (!t.tournament || ['AVAILABLE', 'SIGN_IN'].includes(t.tournament.eligibility))).map(t => [t.id, t]))
  return catalog.rooms.flatMap(room => {
    const { currentParticipants: count, participantCapacity: capacity } = room
    if (room.currency !== 'COINS' || room.status !== 'PENDING_ENTRANTS' || room.viewerJoined ||
      !Number.isInteger(count) || !Number.isInteger(capacity) || count < 1 || capacity <= count || capacity < 4) return []
    const template = templates.get(room.templateId)
    const game = GAME_MANIFESTS.find(item => item.id === template?.gameId)
    return game ? [{ game, count, capacity }] : []
  }).sort((a, b) => (a.capacity - a.count) - (b.capacity - b.count))[0]
}
