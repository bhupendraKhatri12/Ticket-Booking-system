import { Subject, firstValueFrom } from 'rxjs';
import { DatabaseUnavailableException } from '../database/database-breaker.js';
import { TicketsService } from './tickets.service.js';

describe('TicketsService', () => {
  const setUp = () => {
    const findTiersWithSeats = vi.fn().mockResolvedValue([]);
    const service = new TicketsService(
      { findTiersWithSeats, findByLabels: vi.fn() },
      {
        findLockedByOthers: vi.fn().mockResolvedValue([]),
        lock: vi.fn(),
        unlock: vi.fn(),
      },
      { changes: new Subject<void>(), publish: vi.fn() },
    );
    return { service, findTiersWithSeats };
  };

  it('should read the seats once for requests that arrive together', async () => {
    const { service, findTiersWithSeats } = setUp();

    await Promise.all([service.findSeatMap(), service.findSeatMap()]);
    expect(findTiersWithSeats).toHaveBeenCalledTimes(1);
  });

  it('should read again once the last read has finished, even if it failed', async () => {
    const { service, findTiersWithSeats } = setUp();
    findTiersWithSeats.mockRejectedValueOnce(new Error('down'));

    await expect(service.findSeatMap()).rejects.toThrow('down');
    await service.findSeatMap();
    expect(findTiersWithSeats).toHaveBeenCalledTimes(2);
  });

  it('should show what was last known while the database is down', async () => {
    const { service, findTiersWithSeats } = setUp();
    const tiers = [{ code: 'VIP', name: 'VIP', priceCents: 1, seats: [] }];
    findTiersWithSeats.mockResolvedValueOnce(tiers);
    expect(await service.findSeatMap()).toEqual({ tiers, isStale: false });

    findTiersWithSeats.mockRejectedValueOnce(
      new DatabaseUnavailableException(),
    );
    expect(await service.findSeatMap()).toEqual({ tiers, isStale: true });
  });

  it('should not reuse a read for live pages that began before the change', async () => {
    const { service, findTiersWithSeats } = setUp();
    findTiersWithSeats.mockReturnValueOnce(new Promise(() => {}));
    void service.findSeatMap();

    await firstValueFrom(service.watchSeatMap());
    expect(findTiersWithSeats).toHaveBeenCalledTimes(2);
  });
});
