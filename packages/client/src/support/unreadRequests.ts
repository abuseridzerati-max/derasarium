// A provider survives account changes. Invalidate even if a response is
// already buffered when the account switches or a newer read supersedes it.
export function createUnreadRequests() {
  let active = false
  let pending: AbortController | null = null
  function cancel() {
    pending?.abort()
    pending = null
  }
  return {
    activate() {
      active = true
      return () => {
        active = false
        cancel()
      }
    },
    cancel,
    async run<T>(load: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void) {
      if (!active) return
      cancel()
      const controller = new AbortController()
      pending = controller
      try {
        const result = await load(controller.signal)
        if (pending === controller && !controller.signal.aborted) apply(result)
      } finally {
        if (pending === controller) pending = null
      }
    },
  }
}
