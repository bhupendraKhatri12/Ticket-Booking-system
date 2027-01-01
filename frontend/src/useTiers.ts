import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchSeatMap, watchSeatMap, type SeatUpdate, type Tier } from './api'

const REFRESH_MS = 5000
/** While changes arrive by themselves, only check now and then that none was missed. */
const LIVE_REFRESH_MS = 30_000

/** Loads the seats and keeps them fresh while the page is open. */
export function useTiers() {
  const [tiers, setTiers] = useState<Tier[]>()
  const [isOffline, setIsOffline] = useState(false)
  const lastSent = useRef(0)
  const lastShown = useRef(0)

  /** Returns the latest seats, or nothing if they can't be known right now. */
  const refresh = useCallback(async () => {
    // A slow, older answer must not overwrite a newer one, or seats that were
    // just booked would look free again. Compare with the last answer shown, not
    // the last request sent: if answers take longer than REFRESH_MS, there is
    // always a newer request on its way.
    const id = ++lastSent.current
    try {
      const latest = await fetchSeatMap()
      if (id > lastShown.current) {
        lastShown.current = id
        setTiers(latest.tiers)
        setIsOffline(latest.isStale)
      }
      return latest.isStale ? undefined : latest.tiers
    } catch {
      // Keep showing the last known availability.
      if (id > lastShown.current) {
        lastShown.current = id
        setIsOffline(true)
      }
    }
  }, [])

  const show = useCallback((update: SeatUpdate) => {
    // Newer than every answer that is still on its way.
    lastShown.current = ++lastSent.current
    setIsOffline(update.isStale)
    setTiers((current) => update.tiers ?? withChanges(current, update.seats))
  }, [])

  useEffect(() => {
    let live = watchSeatMap(show)
    let refreshedAt = Date.now()
    const first = setTimeout(refresh)
    const timer = setInterval(() => {
      // The browser gives up for good if the server refuses, so start over.
      if (live.readyState === EventSource.CLOSED) {
        live = watchSeatMap(show)
      }
      const isLive = live.readyState === EventSource.OPEN
      if (!isLive || Date.now() - refreshedAt >= LIVE_REFRESH_MS) {
        refreshedAt = Date.now()
        refresh()
      }
    }, REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      live.close()
    }
  }, [refresh, show])

  return { tiers, isOffline, refresh }
}

function withChanges(tiers: Tier[] | undefined, changes: NonNullable<SeatUpdate['seats']>) {
  const available = new Map(changes.map((seat) => [seat.label, seat.available]))
  return tiers?.map((tier) => ({
    ...tier,
    seats: tier.seats.map((seat) => ({
      ...seat,
      available: available.get(seat.label) ?? seat.available,
    })),
  }))
}
