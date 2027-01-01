import type { Request, Response } from 'express';
import { EventEmitter } from 'node:events';
import { loadShedding } from './load-shedding.js';

describe('loadShedding', () => {
  const shared = loadShedding({ maxReads: 1, maxWrites: 1, maxLive: 1 });

  const send = (method: string, path = '/api/v1/tickets', shed = shared) => {
    const response = Object.assign(new EventEmitter(), {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockReturnThis(),
      json: vi.fn(),
    });
    const next = vi.fn();
    shed({ method, path } as Request, response as unknown as Response, next);
    return { response, next };
  };

  it('should refuse only what is past its limit, until a request finishes', () => {
    const first = send('GET');
    const second = send('GET');

    expect(first.next).toHaveBeenCalled();
    expect(second.next).not.toHaveBeenCalled();
    expect(second.response.status).toHaveBeenCalledWith(503);
    // Buyers and health checks still get through.
    expect(send('POST').next).toHaveBeenCalled();
    expect(send('GET', '/api/v1/health').next).toHaveBeenCalled();

    first.response.emit('close');
    expect(send('GET').next).toHaveBeenCalled();
  });

  it('should limit live pages without letting them use up the reads', () => {
    const shed = loadShedding({ maxReads: 1, maxWrites: 1, maxLive: 1 });
    const open = (path?: string) => send('GET', path, shed).next;

    expect(open('/api/v1/tickets/live')).toHaveBeenCalled();
    expect(open('/api/v1/tickets/live')).not.toHaveBeenCalled();
    expect(open('/api/v1/tickets')).toHaveBeenCalled();
  });
});
