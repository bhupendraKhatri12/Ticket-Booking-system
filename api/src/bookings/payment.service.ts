import { Injectable, Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';

export interface ChargeRequest {
  bookingId: string;
  amountCents: number;
  outcome: 'success' | 'failure';
}

/** Stands in for a real payment provider. No money moves. */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  /** Resolves to true if the payment went through. */
  async charge(request: ChargeRequest): Promise<boolean> {
    await delay(50);
    return request.outcome === 'success';
  }

  async refund(bookingId: string, amountCents: number): Promise<void> {
    this.logger.warn(`Refunded ${amountCents} cents for booking ${bookingId}`);
  }
}
