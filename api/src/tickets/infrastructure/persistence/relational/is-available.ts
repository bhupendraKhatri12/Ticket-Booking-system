/** A seat can be taken if it's free, or if someone's hold on it ran out. */
export const isAvailable = (alias: string) =>
  `(${alias}.status = 'AVAILABLE' OR (${alias}.status = 'HELD' AND ${alias}.heldUntil < now()))`;
