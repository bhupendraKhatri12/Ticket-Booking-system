import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchTiers, type Tier } from './api'

const REFRESH_MS = 5000

/** Loads the seats and keeps them fresh while the page is open. */
export function useTiers() {
  const [tiers, setTiers] = useState<Tier[]>()
  const [isOffline, setIsOffline] = useState(false)
  const lastSent = useRef(0)
  const lastShown = useRef(0)

  /** Returns the latest seats, or nothing if the server can't be reached. */
  const refresh = useCallback(async () => {
    // A slow, older answer must not overwrite a newer one, or seats that were
    // just booked would look free again. Compare with the last answer shown, not
    // the last request sent: if answers take longer than REFRESH_MS, there is
    // always a newer request on its way.
    const id = ++lastSent.current
    try {
      const latest = await fetchTiers()
      if (id > lastShown.current) {
        lastShown.current = id
        setTiers(latest)
        setIsOffline(false)
      }
      return latest
    } catch {
      // Keep showing the last known availability.
      if (id > lastShown.current) {
        lastShown.current = id
        setIsOffline(true)
      }
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(refresh)
    const timer = setInterval(refresh, REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [refresh])

  return { tiers, isOffline, refresh }
}
