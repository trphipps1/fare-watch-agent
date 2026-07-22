import type { FareProvider, FareQuery, Offer, Order, Passenger } from "../provider.js";

type DuffelProviderOptions = {
  apiKey?: string;
  baseUrl?: string;
  duffelVersion?: string;
};

type DuffelOffer = {
  id: string;
  total_amount: string;
  total_currency: string;
  expires_at?: string;
  created_at?: string;
  slices?: Array<{
    origin?: { iata_code?: string };
    destination?: { iata_code?: string };
    segments?: Array<{ departing_at?: string }>;
  }>;
  conditions?: {
    refund_before_departure?: {
      allowed?: boolean;
    };
  };
};

export class DuffelProvider implements FareProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly duffelVersion: string;

  constructor(options: DuffelProviderOptions = {}) {
    const apiKey = options.apiKey ?? process.env.DUFFEL_API_KEY;
    if (!apiKey) {
      throw new Error("DUFFEL_API_KEY is required for the Duffel provider.");
    }

    if (!apiKey.startsWith("duffel_test") && process.env.FARE_WATCH_ALLOW_LIVE !== "1") {
      throw new Error("Refusing to use a live Duffel key unless FARE_WATCH_ALLOW_LIVE=1 is set.");
    }

    this.apiKey = apiKey;
    this.baseUrl = options.baseUrl ?? "https://api.duffel.com";
    this.duffelVersion = options.duffelVersion ?? "v2";
  }

  async searchOffers(query: FareQuery): Promise<Offer[]> {
    const offerRequest = await this.request<{ data: { id: string } }>("/air/offer_requests", {
      method: "POST",
      body: JSON.stringify({
        data: {
          slices: [
            {
              origin: query.origin,
              destination: query.destination,
              departure_date: query.departDate
            }
          ],
          passengers: [{ type: "adult" }],
          cabin_class: query.cabin
        }
      })
    });

    const offers = await this.request<{ data: DuffelOffer[] }>(
      `/air/offers?offer_request_id=${encodeURIComponent(offerRequest.data.id)}`,
      { method: "GET" }
    );

    return offers.data.map((offer) => this.mapOffer(offer, query));
  }

  async createOrder(offerId: string, passenger: Passenger, approvalToken: string): Promise<Order> {
    if (!approvalToken) {
      throw new Error("approvalToken is required.");
    }

    const idempotencyKey = approvalToken;
    const response = await this.request<{
      data: {
        id: string;
        total_amount?: string;
        total_currency?: string;
        created_at?: string;
      };
    }>("/air/orders", {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify({
        data: {
          selected_offers: [offerId],
          passengers: [
            {
              type: "adult",
              given_name: passenger.givenName,
              family_name: passenger.familyName,
              email: passenger.email
            }
          ]
          // Duffel order creation normally also needs payment details or test mode setup.
          // This sample leaves payment fields out because they are account and guide specific.
        }
      })
    });

    return {
      id: response.data.id,
      offerId,
      status: "created",
      totalAmount: Number(response.data.total_amount ?? 0),
      currency: response.data.total_currency ?? "UNKNOWN",
      source: "duffel",
      createdAt: response.data.created_at ?? new Date().toISOString(),
      idempotencyKey
    };
  }

  private mapOffer(offer: DuffelOffer, query: FareQuery): Offer {
    const slice = offer.slices?.[0];
    const origin = slice?.origin?.iata_code ?? query.origin;
    const destination = slice?.destination?.iata_code ?? query.destination;
    const departingAt = slice?.segments?.[0]?.departing_at;

    return {
      id: offer.id,
      route: `${origin}-${destination}`,
      // Duffel segment departure times include a time. This sample keeps the requested date.
      departDate: departingAt?.slice(0, 10) ?? query.departDate,
      cabin: query.cabin,
      totalAmount: Number(offer.total_amount),
      currency: offer.total_currency,
      expiresAt: offer.expires_at ?? offer.created_at ?? new Date().toISOString(),
      refundable: offer.conditions?.refund_before_departure?.allowed ?? false,
      source: "duffel"
    };
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.apiKey}`);
    headers.set("Duffel-Version", this.duffelVersion);
    headers.set("Content-Type", "application/json");

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Duffel request failed ${response.status}: ${body}`);
    }

    return (await response.json()) as T;
  }
}
