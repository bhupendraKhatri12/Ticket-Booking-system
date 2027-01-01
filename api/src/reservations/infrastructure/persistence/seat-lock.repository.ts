/** How long a buyer has to pay. After this, the seats are free again. */
export const RESERVATION_SECONDS = 600;

export interface LockResult {
  /** Seats that another reservation has. If there are any, nothing was locked. */
  taken: string[];
  /** Time until the locks delete themselves. Null if the store didn't answer. */
  secondsLeft: number | null;
}

/**
 * Remembers who is buying which seat right now. It is a helper, not the source
 * of truth: the database decides who owns a seat, so none of these methods fail
 * when the store is unreachable.
 */
export abstract class SeatLockRepository {
  /** Locks every seat for one reservation, or none of them. */
  abstract lock(reservationId: string, seats: string[]): Promise<LockResult>;

  /** Unlocks only what this reservation still owns. */
  abstract unlock(reservationId: string, seats: string[]): Promise<void>;

  /** Which of these seats are locked, not counting the given reservation's own. */
  abstract findLockedByOthers(
    seats: string[],
    reservationId?: string,
  ): Promise<string[]>;
}
