import { HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export interface LoadLimits {
  maxReads: number;
  maxWrites: number;
  /** Pages that keep a connection open to hear about changes. */
  maxLive: number;
}

/**
 * Past a limit, answers 503 at once instead of queueing. A queue that only grows
 * makes every request time out, including the ones that could have been served.
 *
 * Reads and writes are counted apart, so a crowd refreshing the seat map can't
 * crowd out the buyers who are paying. Live pages are counted apart too: they
 * stay connected for as long as they are open, but cost almost nothing. The
 * limits are per API process.
 */
export function loadShedding({ maxReads, maxWrites, maxLive }: LoadLimits) {
  const max = { reads: maxReads, writes: maxWrites, live: maxLive };
  const active = { reads: 0, writes: 0, live: 0 };

  return (request: Request, response: Response, next: NextFunction) => {
    // A busy copy is still a healthy one: don't let the load balancer drop it.
    if (request.path.endsWith('/health')) {
      return next();
    }

    const kind = kindOf(request);
    if (active[kind] >= max[kind]) {
      response
        .status(HttpStatus.SERVICE_UNAVAILABLE)
        .setHeader('Retry-After', '1')
        .json({
          code: 'OVERLOADED',
          message: 'Too many people right now. Please try again in a moment.',
        });
      return;
    }

    active[kind] += 1;
    response.once('close', () => {
      active[kind] -= 1;
    });
    next();
  };
}

function kindOf({ method, path }: Request) {
  if (method !== 'GET') {
    return 'writes';
  }
  return path.endsWith('/tickets/live') ? 'live' : 'reads';
}
