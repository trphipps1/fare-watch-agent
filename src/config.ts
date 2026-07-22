import { readFile } from "node:fs/promises";
import type { Cabin, FareQuery } from "./provider.js";

export type ProviderName = "mock" | "duffel";

export type FareWatchConfig = FareQuery & {
  targetAmount: number;
  pollSeconds: number;
  provider: ProviderName;
  allowNonRefundable?: boolean;
};

export async function readConfig(path = "fare-watch.config.json"): Promise<FareWatchConfig> {
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as Partial<FareWatchConfig>;

  const cabin = parsed.cabin ?? "economy";
  assertCabin(cabin);

  if (!parsed.origin || !parsed.destination || !parsed.departDate || !parsed.currency) {
    throw new Error("Config requires origin, destination, departDate, and currency.");
  }

  if (typeof parsed.targetAmount !== "number" || typeof parsed.pollSeconds !== "number") {
    throw new Error("Config requires numeric targetAmount and pollSeconds.");
  }

  const provider = parsed.provider ?? "mock";
  if (provider !== "mock" && provider !== "duffel") {
    throw new Error("Config provider must be mock or duffel.");
  }

  return {
    origin: parsed.origin,
    destination: parsed.destination,
    departDate: parsed.departDate,
    cabin,
    currency: parsed.currency,
    targetAmount: parsed.targetAmount,
    pollSeconds: parsed.pollSeconds,
    provider,
    allowNonRefundable: parsed.allowNonRefundable ?? false
  };
}

function assertCabin(value: string): asserts value is Cabin {
  if (!["economy", "premium_economy", "business", "first"].includes(value)) {
    throw new Error("Config cabin must be economy, premium_economy, business, or first.");
  }
}
