import type { FareProvider, FareQuery, Offer, Order, Passenger } from "../provider.js";

export type MockProviderOptions = {
  seed?: number;
  baseAmount?: number;
  driftPerSearch?: number;
  currency?: string;
};

export class MockProvider implements FareProvider {
  private state: number;
  private searches = 0;
  private readonly baseAmount: number;
  private readonly driftPerSearch: number;
  private readonly currency?: string;

  constructor(options: MockProviderOptions = {}) {
    this.state = options.seed ?? 12345;
    this.baseAmount = options.baseAmount ?? 390;
    this.driftPerSearch = options.driftPerSearch ?? -18;
    this.currency = options.currency;
  }

  async searchOffers(query: FareQuery): Promise<Offer[]> {
    this.searches += 1;
    const jitter = Math.round((this.nextFloat() - 0.5) * 22);
    const amount = Math.max(80, this.baseAmount + this.driftPerSearch * this.searches + jitter);
    const route = `${query.origin}-${query.destination}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    return [
      {
        id: `mock-${route}-${query.departDate}-${this.searches}`,
        route,
        departDate: query.departDate,
        cabin: query.cabin,
        totalAmount: amount,
        currency: this.currency ?? query.currency,
        expiresAt,
        refundable: true,
        source: "mock"
      }
    ];
  }

  async createOrder(offerId: string, _passenger: Passenger, approvalToken: string): Promise<Order> {
    if (!approvalToken) {
      throw new Error("approvalToken is required.");
    }

    return {
      id: `order-${offerId}`,
      offerId,
      status: "created",
      totalAmount: 0,
      currency: this.currency ?? "USD",
      source: "mock",
      createdAt: new Date().toISOString(),
      idempotencyKey: approvalToken
    };
  }

  private nextFloat(): number {
    this.state = (1664525 * this.state + 1013904223) >>> 0;
    return this.state / 0x100000000;
  }
}
