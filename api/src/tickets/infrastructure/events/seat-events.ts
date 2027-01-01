import type { Observable } from 'rxjs';

/**
 * Tells every API process that seats were taken or freed.
 *
 * Only a hint to look again, and it can get lost. Whoever listens must read the
 * seats, and must also read them now and then without a hint.
 */
export abstract class SeatEvents {
  abstract readonly changes: Observable<void>;

  /** Doesn't wait and never fails. Call it after the change is visible. */
  abstract publish(): void;
}
