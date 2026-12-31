// Remembers things for this browser tab, so that refreshing the page doesn't lose
// a reservation or a payment that is on its way.

export function load<T>(key: string): T | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

export function save(key: string, value: unknown) {
  try {
    if (value === undefined) {
      sessionStorage.removeItem(key)
    } else {
      sessionStorage.setItem(key, JSON.stringify(value))
    }
  } catch {
    // The browser doesn't allow it. Everything still works until a refresh.
  }
}
