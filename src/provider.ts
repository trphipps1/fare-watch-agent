export type Cabin = "economy" | "premium_economy" | "business" | "first";

export type FareQuery = {
  origin: string;
  destination: string;
  departDate: string;
  cabin: Cabin;
  currency: string;
};

export type Offer = {
  id: string;
  route: string;
  departDate: string;
  cabin: Cabin;
  totalAmount: number;
  currency: string;
  expiresAt: string;
  refundable: boolean;
  source: string;
};

export type Passenger = {
  givenName: string;
  familyName: string;
  email: string;
};

export type Order = {
  id: string;
  offerId: string;
  status: "created";
  totalAmount: number;
  currency: string;
  source: string;
  createdAt: string;
  idempotencyKey: string;
};

export interface FareProvider {
  searchOffers(query: FareQuery): Promise<Offer[]>;
  createOrder(offerId: string, passenger: Passenger, approvalToken: string): Promise<Order>;
}
