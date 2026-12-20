import { useCallback, useEffect, useState } from 'react'
import type {
  PlayerGameRatingSummary,
  PlayerOverallRatingSummary,
  PlayerRatingsResponse,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from './api'

const EMPTY_SUMMARY: PlayerOverallRatingSummary = {
  highestRating: null,
  highestRatingGameId: null,
  highestTier: null,
  averageRating: null,
  ratedGamesCount: 0,
  totalRatedMatches: 0,
  totalWins: 0,
  totalLosses: 0,
  totalDraws: 0,
}

export function usePlayerRatings() {
  const { user } = useAuth()
  const [ratings, setRatings] = useState<Record<string, PlayerGameRatingSummary>>({})
  const [summary, setSummary] = useState<PlayerOverallRatingSummary>(EMPTY_SUMMARY)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(() => {
    if (!user) {
      setRatings({})
      setSummary(EMPTY_SUMMARY)
      return
    }
    setLoading(true)
    apiFetch<PlayerRatingsResponse>('/api/users/me/ratings')
      .then((res) => {
        setRatings(res.ratings ?? {})
        setSummary(res.summary ?? EMPTY_SUMMARY)
      })
      .catch(() => {
        // Non-blocking rating enhancement; retain previous state on transient network failure.
      })
      .finally(() => setLoading(false))
  }, [user])

  useEffect(() => {
    refresh()
  }, [refresh])

  return { ratings, summary, loading, refresh }
}
