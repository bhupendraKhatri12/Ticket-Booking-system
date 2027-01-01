import { HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export interface LoadLimits {
  maxReads: number;
  maxWrites: number;
}

/**
 * Past a limit, answers 503 at once instead of queueing. A queue that only grows
 * makes every request time out, including the ones that could have been served.
 *
 * Reads and writes are counted apart, so a crowd refreshing the seat map can't
 * crowd out the buyers who are paying. The limits are per API process.
 */
export function loadShedding({ maxReads, maxWrites }: LoadLimits) {
  const active = { reads: 0, writes: 0 };

  return (request: Request, response: Response, next: NextFunction) => {
    // A busy copy is still a healthy one: don't let the load balancer drop it.
    if (request.path.endsWith('/health')) {
      return next();
    }

    const kind = request.method === 'GET' ? 'reads' : 'writes';
    if (active[kind] >= (kind === 'reads' ? maxReads : maxWrites)) {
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
