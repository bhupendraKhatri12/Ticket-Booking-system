import { useCallback, useEffect, useState } from 'react'
import { fetchTiers, type Tier } from './api'

const REFRESH_MS = 5000

/** Loads ticket availability and keeps it fresh while the page is open. */
export function useTiers() {
  const [tiers, setTiers] = useState<Tier[]>()
  const [isOffline, setIsOffline] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setTiers(await fetchTiers())
      setIsOffline(false)
    } catch {
      // Keep showing the last known availability.
      setIsOffline(true)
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
