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
    );
    return { service, findTiersWithSeats };
  };

  it('should read the seats once for requests that arrive together', async () => {
    const { service, findTiersWithSeats } = setUp();

    await Promise.all([
      service.findTiersWithSeats(),
      service.findTiersWithSeats(),
    ]);
    expect(findTiersWithSeats).toHaveBeenCalledTimes(1);
  });

  it('should read again once the last read has finished, even if it failed', async () => {
    const { service, findTiersWithSeats } = setUp();
    findTiersWithSeats.mockRejectedValueOnce(new Error('down'));

    await expect(service.findTiersWithSeats()).rejects.toThrow('down');
    await service.findTiersWithSeats();
    expect(findTiersWithSeats).toHaveBeenCalledTimes(2);
  });
});
