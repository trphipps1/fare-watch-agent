import type { FareProvider, Offer, Order, Passenger } from "./provider.js";

export type GuardrailConfig = {
  targetAmount: number;
  allowNonRefundable?: boolean;
};

export class BookingGuardrails {
  private bookingsThisRun = 0;

  validateTargetAmount(targetAmount: number): void {
    if (!Number.isFinite(targetAmount) || targetAmount < 50 || targetAmount > 20000) {
      throw new Error("targetAmount must be between 50 and 20000.");
    }
  }

  assertOfferCanBeBooked(offer: Offer, config: GuardrailConfig): void {
    this.validateTargetAmount(config.targetAmount);

    if (offer.totalAmount > config.targetAmount) {
      throw new Error("Offer is above the configured target amount.");
    }

    if (Date.parse(offer.expiresAt) <= Date.now()) {
      throw new Error("Offer has expired.");
    }

    if (!offer.refundable && config.allowNonRefundable !== true) {
      throw new Error("Offer is nonrefundable and allowNonRefundable is not true.");
    }
  }

  async createApprovedOrder(
    provider: FareProvider,
    offer: Offer,
    passenger: Passenger,
    approvalToken: string,
    config: GuardrailConfig
  ): Promise<Order> {
    if (!approvalToken) {
      throw new Error("approvalToken is required before booking.");
    }

    if (this.bookingsThisRun >= 1) {
      throw new Error("Guardrail blocked a second booking in this run.");
    }

    this.assertOfferCanBeBooked(offer, config);
    const order = await provider.createOrder(offer.id, passenger, approvalToken);
    this.bookingsThisRun += 1;
    return order;
  }
}
