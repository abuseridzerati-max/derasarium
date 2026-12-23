import { memo, useState } from 'react'
import { GAME_MANIFESTS, getGameManifest } from '@derasarium/shared'

type GameArtworkProps = {
  gameId: string
  thumbnailKey?: string
  loading?: 'eager' | 'lazy'
  fetchPriority?: 'high'
  sizes?: string
}

const knownCovers = new Set(GAME_MANIFESTS.map(({ thumbnail }) => thumbnail))

export default memo(function GameArtwork({ gameId, thumbnailKey, loading, fetchPriority, sizes }: GameArtworkProps) {
  const key = thumbnailKey ?? getGameManifest(gameId)?.thumbnail ?? gameId
  const [missing, setMissing] = useState<string>()
  const hasCover = knownCovers.has(key)
  const useFallback = !hasCover || missing === key
  const src = useFallback
    ? `/covers/fallbacks/${hasCover ? key : 'prism-drop'}.svg`
    : `/covers/${key}.webp`

  return (
    <img
      className={useFallback ? 'ac-game-art ac-game-art--fallback' : 'ac-game-art'}
      src={src}
      srcSet={sizes && !useFallback ? `/covers/thumbs/${key}.webp 480w, ${src} 720w` : undefined}
      sizes={useFallback ? undefined : sizes}
      alt=""
      width={useFallback ? 320 : 720}
      height={useFallback ? 180 : 450}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding={fetchPriority === 'high' ? undefined : 'async'}
      onError={useFallback ? undefined : () => setMissing(key)}
    />
  )
})
