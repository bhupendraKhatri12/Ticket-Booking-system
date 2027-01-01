export interface ChargeRequest {
  bookingId: string;
  amountCents: number;
  outcome: 'success' | 'failure';
}

export abstract class PaymentGateway {
  /** Resolves to true if the payment went through. */
  abstract charge(request: ChargeRequest): Promise<boolean>;

  abstract refund(bookingId: string, amountCents: number): Promise<void>;
}
