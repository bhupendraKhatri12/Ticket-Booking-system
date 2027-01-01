import { Injectable, Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import type { ChargeRequest, PaymentGateway } from '../payment.gateway.js';

/** Stands in for a real payment provider. No money moves. */
@Injectable()
export class SimulatedPaymentGateway implements PaymentGateway {
  private readonly logger = new Logger(SimulatedPaymentGateway.name);

  async charge(request: ChargeRequest): Promise<boolean> {
    await delay(50);
    return request.outcome === 'success';
  }

  refund(bookingId: string, amountCents: number): Promise<void> {
    this.logger.warn(`Refunded ${amountCents} cents for booking ${bookingId}`);
    return Promise.resolve();
  }
}
