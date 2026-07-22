import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { BookingGuardrails } from "../src/guardrails.js";
import { DuffelProvider } from "../src/providers/duffel.js";
import { MockProvider } from "../src/providers/mock.js";
import type { FareProvider, FareQuery, Offer, Order, Passenger } from "../src/provider.js";
import { approve, cheapestValidOffer, runWatch, shouldRequestApproval } from "../src/watch.js";
import type { FareWatchConfig } from "../src/config.js";

const baseConfig: FareWatchConfig = {
  origin: "SFO",
  destination: "LHR",
  departDate: "2026-10-15",
  cabin: "economy",
  targetAmount: 320,
  currency: "USD",
  pollSeconds: 1,
  provider: "mock",
  allowNonRefundable: false
};

test("threshold trigger logic requires matching currency and unexpired offer", () => {
  const offer = makeOffer({ totalAmount: 300, currency: "USD" });

  assert.equal(shouldRequestApproval(offer, 320, "USD"), true);
  assert.equal(shouldRequestApproval({ ...offer, totalAmount: 330 }, 320, "USD"), false);
  assert.equal(shouldRequestApproval({ ...offer, currency: "EUR" }, 320, "USD"), false);
  assert.equal(shouldRequestApproval({ ...offer, expiresAt: "2020-01-01T00:00:00.000Z" }, 320, "USD"), false);
});

test("cheapestValidOffer ignores wrong currency and expired offers", () => {
  const offers = [
    makeOffer({ id: "expired", totalAmount: 100, expiresAt: "2020-01-01T00:00:00.000Z" }),
    makeOffer({ id: "eur", totalAmount: 90, currency: "EUR" }),
    makeOffer({ id: "best", totalAmount: 250 }),
    makeOffer({ id: "worse", totalAmount: 300 })
  ];

  assert.equal(cheapestValidOffer(offers, "USD")?.id, "best");
});

test("state machine moves from watching to pending approval to booked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fare-watch-"));
  const approvalsDir = join(dir, "approvals");
  const statePath = join(dir, "state.json");
  const provider = new FixedProvider(makeOffer({ totalAmount: 300 }));

  try {
    const pending = await runWatch(provider, baseConfig, { approvalsDir, statePath }, { once: true });
    assert.equal(pending.status, "PENDING_APPROVAL");
    assert.ok(pending.approvalId);

    const approvalPath = join(approvalsDir, `pending-${pending.approvalId}.json`);
    const approval = JSON.parse(await readFile(approvalPath, "utf8")) as { status: string; summary: string };
    assert.equal(approval.status, "pending");
    assert.match(approval.summary, /SFO-LHR/);

    await approve(pending.approvalId, approvalsDir);
    const booked = await runWatch(provider, baseConfig, { approvalsDir, statePath }, { once: true });

    assert.equal(booked.status, "BOOKED");
    assert.equal(booked.order?.offerId, "offer-1");
    assert.equal(booked.order?.idempotencyKey, `approval-${pending.approvalId}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("guardrails refuse to book without approval token", async () => {
  const guardrails = new BookingGuardrails();
  const provider = new FixedProvider(makeOffer({ totalAmount: 300 }));

  await assert.rejects(
    () => guardrails.createApprovedOrder(provider, makeOffer({ totalAmount: 300 }), passenger, "", baseConfig),
    /approvalToken is required/
  );
});

test("guardrails refuse a second booking in one run", async () => {
  const guardrails = new BookingGuardrails();
  const provider = new FixedProvider(makeOffer({ totalAmount: 300 }));

  await guardrails.createApprovedOrder(provider, makeOffer({ totalAmount: 300 }), passenger, "approval-one", baseConfig);

  await assert.rejects(
    () =>
      guardrails.createApprovedOrder(provider, makeOffer({ id: "offer-2", totalAmount: 300 }), passenger, "approval-two", baseConfig),
    /second booking/
  );
});

test("Duffel provider refuses live keys without override", () => {
  const previous = process.env.FARE_WATCH_ALLOW_LIVE;
  delete process.env.FARE_WATCH_ALLOW_LIVE;

  try {
    assert.throws(() => new DuffelProvider({ apiKey: "duffel_live_example" }), /Refusing to use a live Duffel key/);
    assert.doesNotThrow(() => new DuffelProvider({ apiKey: "duffel_test_example" }));
  } finally {
    if (previous === undefined) {
      delete process.env.FARE_WATCH_ALLOW_LIVE;
    } else {
      process.env.FARE_WATCH_ALLOW_LIVE = previous;
    }
  }
});

test("mock provider is deterministic for the same seed", async () => {
  const query: FareQuery = {
    origin: "SFO",
    destination: "LHR",
    departDate: "2026-10-15",
    cabin: "economy",
    currency: "USD"
  };
  const first = new MockProvider({ seed: 777 });
  const second = new MockProvider({ seed: 777 });

  const firstAmounts = [
    (await first.searchOffers(query))[0]?.totalAmount,
    (await first.searchOffers(query))[0]?.totalAmount,
    (await first.searchOffers(query))[0]?.totalAmount
  ];
  const secondAmounts = [
    (await second.searchOffers(query))[0]?.totalAmount,
    (await second.searchOffers(query))[0]?.totalAmount,
    (await second.searchOffers(query))[0]?.totalAmount
  ];

  assert.deepEqual(firstAmounts, secondAmounts);
});

const passenger: Passenger = {
  givenName: "Ada",
  familyName: "Lovelace",
  email: "ada@example.com"
};

function makeOffer(overrides: Partial<Offer> = {}): Offer {
  return {
    id: "offer-1",
    route: "SFO-LHR",
    departDate: "2026-10-15",
    cabin: "economy",
    totalAmount: 300,
    currency: "USD",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    refundable: true,
    source: "test",
    ...overrides
  };
}

class FixedProvider implements FareProvider {
  constructor(private readonly offer: Offer) {}

  async searchOffers(_query: FareQuery): Promise<Offer[]> {
    return [this.offer];
  }

  async createOrder(offerId: string, _passenger: Passenger, approvalToken: string): Promise<Order> {
    if (!approvalToken) {
      throw new Error("approvalToken is required.");
    }

    return {
      id: "order-1",
      offerId,
      status: "created",
      totalAmount: this.offer.totalAmount,
      currency: this.offer.currency,
      source: "test",
      createdAt: new Date().toISOString(),
      idempotencyKey: approvalToken
    };
  }
}
