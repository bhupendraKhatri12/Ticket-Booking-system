import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  BrokenCircuitError,
  CircuitState,
  SamplingBreaker,
  circuitBreaker,
  handleWhen,
} from 'cockatiel';

/** The database can't be reached. The request can be sent again later. */
export class DatabaseUnavailableException extends HttpException {
  constructor(cause?: unknown) {
    super(
      {
        code: 'DATABASE_UNAVAILABLE',
        message:
          "We can't reach our booking system right now. Please try again in a moment.",
      },
      HttpStatus.SERVICE_UNAVAILABLE,
      { cause },
    );
  }
}

const DOWN_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
  // https://www.postgresql.org/docs/current/errcodes-appendix.html
  '08000', // connection exceptions
  '08001',
  '08003',
  '08004',
  '08006',
  '53300', // too many connections
  '57P01', // shutting down, crashed, or still starting
  '57P02',
  '57P03',
]);

const DOWN_MESSAGES =
  /^Connection terminated|^timeout exceeded when trying to connect|is not queryable/;

/** Not every error: a wrong query says nothing about the database's health. */
const isDatabaseDown = (error: unknown): error is Error =>
  error instanceof Error &&
  (('code' in error && DOWN_CODES.has(String(error.code))) ||
    DOWN_MESSAGES.test(error.message));

/**
 * Stops calling the database for a moment when it keeps failing. Requests then
 * get an answer at once instead of each waiting for its own timeout.
 *
 * Each API process has its own, and finds out for itself.
 */
@Injectable()
export class DatabaseBreaker {
  private readonly logger = new Logger(DatabaseBreaker.name);
  private readonly breaker = circuitBreaker(handleWhen(isDatabaseDown), {
    // Opens when more than half of at least 5 calls within 10 seconds failed.
    breaker: new SamplingBreaker({
      threshold: 0.5,
      duration: 10_000,
      minimumRps: 0.5,
    }),
    // Then one call at a time finds out whether the database is back.
    halfOpenAfter: 5_000,
  });

  constructor() {
    this.breaker.onBreak(() =>
      this.logger.error('PostgreSQL keeps failing. Pausing calls to it.'),
    );
    this.breaker.onReset(() => this.logger.log('PostgreSQL is back'));
  }

  /**
   * Puts every method of a repository behind the breaker, except `alwaysTry`:
   * those reach the database even while the breaker is open.
   */
  protect<T extends object>(repository: T, alwaysTry: (keyof T)[] = []): T {
    return new Proxy(repository, {
      get: (target, name: string & keyof T) => {
        const member: unknown = target[name];
        if (typeof member !== 'function' || name === 'constructor') {
          return member;
        }
        return (...args: unknown[]) => {
          const call = () =>
            Reflect.apply(member, target, args) as Promise<unknown>;
          return this.translate(
            alwaysTry.includes(name) ? call : () => this.run(call),
          );
        };
      },
    });
  }

  private run<R>(call: () => Promise<R>): Promise<R> {
    // One call is already finding out. Don't make the others wait for it.
    if (this.breaker.state === CircuitState.HalfOpen) {
      throw new BrokenCircuitError();
    }
    return this.breaker.execute(call);
  }

  private async translate<R>(call: () => Promise<R>): Promise<R> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof BrokenCircuitError) {
        throw new DatabaseUnavailableException(error);
      }
      if (isDatabaseDown(error)) {
        this.logger.warn(`PostgreSQL failed: ${error.message}`);
        throw new DatabaseUnavailableException(error);
      }
      throw error;
    }
  }
}
