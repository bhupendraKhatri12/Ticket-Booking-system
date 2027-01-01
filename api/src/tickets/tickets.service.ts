import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  defer,
  exhaustMap,
  filter,
  map,
  merge,
  scan,
  shareReplay,
  takeUntil,
  throttleTime,
  timer,
} from 'rxjs';
import { DatabaseUnavailableException } from '../database/database-breaker.js';
import { SeatLockRepository } from '../reservations/infrastructure/persistence/seat-lock.repository.js';
import type { SeatChange, SeatMap, SeatUpdate } from './domain/seat-map.js';
import type { Tier } from './domain/tier.js';
import { SeatEvents } from './infrastructure/events/seat-events.js';
import { TicketRepository } from './infrastructure/persistence/ticket.repository.js';

/** However many seats change, live pages cost one read per second at most. */
const LIVE_MIN_INTERVAL_MS = 1_000;
/** Finds what nobody announces: reservations that ran out, and lost messages. */
const LIVE_REFRESH_MS = 5_000;

interface LiveUpdate {
  map: SeatMap;
  /** What changed since the last update. */
  seats: SeatChange[];
  isStaleChanged: boolean;
}

@Injectable()
export class TicketsService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(TicketsService.name);
  private readonly stopped = new Subject<void>();
  private pending?: Promise<SeatMap>;
  private lastKnown?: Tier[];

  /** Shared by every live page of this process, and idle while there are none. */
  private readonly liveMap: Observable<LiveUpdate>;

  constructor(
    private readonly ticketRepository: TicketRepository,
    private readonly seatLockRepository: SeatLockRepository,
    private readonly seatEvents: SeatEvents,
  ) {
    this.liveMap = merge(
      timer(0, LIVE_REFRESH_MS),
      this.seatEvents.changes,
    ).pipe(
      throttleTime(LIVE_MIN_INTERVAL_MS, undefined, {
        leading: true,
        trailing: true,
      }),
      // Not the shared read below: it may have started before the change.
      exhaustMap(() =>
        defer(() => this.readSeatMap()).pipe(
          catchError((error: Error) => {
            this.logger.warn(`Could not refresh live pages: ${error.message}`);
            return EMPTY;
          }),
        ),
      ),
      scan(
        (last: LiveUpdate | undefined, map: SeatMap): LiveUpdate => ({
          map,
          seats: last ? changedSeats(last.map.tiers, map.tiers) : [],
          isStaleChanged: last?.map.isStale !== map.isStale,
        }),
        undefined,
      ),
      filter((update) => update !== undefined),
      filter(({ seats, isStaleChanged }) => isStaleChanged || seats.length > 0),
      takeUntil(this.stopped),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  }

  /** Ends the live connections. Otherwise the server would wait for them. */
  beforeApplicationShutdown() {
    this.stopped.next();
  }

  /**
   * Every seat, from the front of the hall to the back. A snapshot for display
   * only: it can be out of date by the time the user books, so the booking step
   * always checks again under a lock.
   *
   * Requests that arrive while one is being read share its answer, so a crowd
   * costs one database read at a time instead of one each.
   */
  findSeatMap(): Promise<SeatMap> {
    this.pending ??= this.readSeatMap().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  /** The whole map first, and then every change as it happens. */
  watchSeatMap(): Observable<SeatUpdate> {
    return this.liveMap.pipe(
      map(({ map, seats }, index) =>
        index === 0 ? map : { seats, isStale: map.isStale },
      ),
    );
  }

  private async readSeatMap(): Promise<SeatMap> {
    try {
      this.lastKnown = await this.readTiersWithSeats();
      return { tiers: this.lastKnown, isStale: false };
    } catch (error) {
      if (error instanceof DatabaseUnavailableException && this.lastKnown) {
        return { tiers: this.lastKnown, isStale: true };
      }
      throw error;
    }
  }

  private async readTiersWithSeats(): Promise<Tier[]> {
    const tiers = await this.ticketRepository.findTiersWithSeats();
    const seats = tiers.flatMap((tier) => tier.seats);
    const locked = new Set(
      await this.seatLockRepository.findLockedByOthers(
        seats.map(({ label }) => label),
      ),
    );
    for (const seat of seats) {
      seat.available &&= !locked.has(seat.label);
    }
    return tiers;
  }
}

function changedSeats(before: Tier[], after: Tier[]): SeatChange[] {
  const known = new Map(
    before.flatMap(({ seats }) => seats.map((s) => [s.label, s.available])),
  );
  return after
    .flatMap(({ seats }) => seats)
    .filter(({ label, available }) => known.get(label) !== available)
    .map(({ label, available }) => ({ label, available }));
}
