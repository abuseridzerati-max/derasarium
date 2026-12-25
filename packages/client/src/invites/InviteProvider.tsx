import { LEXIDUEL_PROTOCOL as lexiVersion, CONNECT_4_AUTHORITY_VERSION as connectVersion, BLITZ_CHESS_AUTHORITY_VERSION as chessVersion, CHECKERS_AUTHORITY_VERSION as checkersVersion } from '@derasarium/shared'
import { heistVersion } from '../lib/heistTransport'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { getGameTitle, type ClientToServerEvents, type InviteReceivedPayload, type ServerToClientEvents } from '@derasarium/shared'
import { io, type Socket } from 'socket.io-client'
import { useAuth } from '../auth/AuthContext'
import { observeLobby } from '../matchmaking/useLobbyCounts'
import { API_URL } from '../lib/api'
import { UsersIcon } from '../components/icons'
import {
  dispatchSupportSocketUpdate,
  dispatchSupportTyping,
  setSupportTypingEmitter,
} from '../support/supportEvents'

type InviteProviderProps = {
  children: ReactNode
  onAcceptInvite: (invite: InviteReceivedPayload) => void
  // False while MatchLoader owns the matchmaking socket (avoids two sockets
  // fighting over presence). Re-enabling reconnects after the match exits.
  enabled?: boolean
  gameSelected?: boolean
}

// Keeps a presence socket open while logged in so friend invites can land
// even when the user isn't already in MatchLoader.
export function InviteProvider({ children, onAcceptInvite, enabled = true, gameSelected = false }: InviteProviderProps) {
  const { user, loading } = useAuth()
  const userId = loading ? null : user?.id ?? null
  const guestViewer = !loading && !userId && gameSelected
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null)
  const [incoming, setIncoming] = useState<InviteReceivedPayload | null>(null)

  useEffect(() => {
    if (guestViewer && enabled) {
      // Observe public availability without binding the guest's match proof.
      setIncoming(null)
      const observer: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, { withCredentials: false, auth: { observeOnly: true } })
      const stop = observeLobby(observer)
      return () => {
        stop()
        observer.disconnect()
      }
    }
    if (!userId || !enabled) {
      socketRef.current?.disconnect()
      socketRef.current = null
      setIncoming(null)
      return
    }

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, {
      withCredentials: true,
      auth: { observeOnly: true, chessVersion, checkersVersion, connectVersion, heistVersion, lexiVersion },
    })
    socketRef.current = socket
    const stop = observeLobby(socket)

    socket.on('inviteReceived', (payload) => {
      setIncoming(payload)
    })
    socket.on('inviteRejected', (payload) => {
      setIncoming((prev) => (prev?.inviteId === payload.inviteId ? null : prev))
    })
    socket.on('support:update', (payload) => {
      dispatchSupportSocketUpdate(payload)
    })
    socket.on('support:typing', (payload) => {
      dispatchSupportTyping(payload)
    })
    setSupportTypingEmitter((payload) => {
      socket.emit('support:typing', payload)
    })

    return () => {
      stop()
      setSupportTypingEmitter(null)
      socket.disconnect()
      socketRef.current = null
    }
  }, [userId, enabled, guestViewer])

  const declineIncoming = useCallback(() => {
    if (!incoming) return
    socketRef.current?.emit('respondInvite', { inviteId: incoming.inviteId, accept: false })
    setIncoming(null)
  }, [incoming])

  const acceptIncoming = useCallback(() => {
    if (!incoming) return
    const invite = incoming
    setIncoming(null)
    onAcceptInvite(invite)
  }, [incoming, onAcceptInvite])

  const onHome = globalThis.location?.pathname === '/'

  return (
    <>
      <div className={`ac-invite-notice${onHome ? ' ac-invite-notice--home' : ''}`} data-pending={Boolean(incoming)}>
        <div role="status" aria-atomic="true">
          {incoming && (
            <>
              <p className="ac-invite-notice__title"><UsersIcon size={20} /> Friend challenge</p>
              <p className="ac-invite-notice__message">
                <strong>{incoming.fromUsername}</strong> invited you to play <strong>{getGameTitle(incoming.gameId)}</strong>.
              </p>
            </>
          )}
        </div>
        {incoming && (
          <div className="ac-invite-notice__actions">
            <button type="button" className="ac-btn ac-btn--primary" onClick={acceptIncoming}>
              Accept challenge
            </button>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={declineIncoming}>
              Decline
            </button>
          </div>
        )}
      </div>
      {children}
    </>
  )
}
