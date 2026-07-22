import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { FareProvider, Offer, Order, Passenger } from "./provider.js";
import type { FareWatchConfig } from "./config.js";
import { BookingGuardrails } from "./guardrails.js";

export type WatchStateName = "WATCHING" | "PENDING_APPROVAL" | "BOOKED" | "EXPIRED";

export type PriceHistoryEntry = {
  checkedAt: string;
  offerId: string;
  totalAmount: number;
  currency: string;
};

export type WatchState = {
  status: WatchStateName;
  priceHistory: PriceHistoryEntry[];
  approvalId?: string;
  order?: Order;
  reason?: string;
};

export type ApprovalRequest = {
  id: string;
  status: "pending" | "approved" | "denied";
  summary: string;
  offer: Offer;
  priceHistory: PriceHistoryEntry[];
  approvalToken?: string;
  createdAt: string;
};

export type WatchPaths = {
  approvalsDir?: string;
  statePath?: string;
};

const defaultPassenger: Passenger = {
  givenName: "Test",
  familyName: "Traveler",
  email: "traveler@example.com"
};

export function cheapestValidOffer(offers: Offer[], currency: string): Offer | undefined {
  return offers
    .filter((offer) => offer.currency === currency)
    .filter((offer) => Date.parse(offer.expiresAt) > Date.now())
    .sort((a, b) => a.totalAmount - b.totalAmount)[0];
}

export function shouldRequestApproval(offer: Offer, targetAmount: number, currency: string): boolean {
  return offer.currency === currency && offer.totalAmount <= targetAmount && Date.parse(offer.expiresAt) > Date.now();
}

export async function runWatch(
  provider: FareProvider,
  config: FareWatchConfig,
  paths: WatchPaths = {},
  options: { once?: boolean; passenger?: Passenger } = {}
): Promise<WatchState> {
  const approvalsDir = paths.approvalsDir ?? "approvals";
  const statePath = paths.statePath ?? "fare-watch-state.json";
  const guardrails = new BookingGuardrails();
  guardrails.validateTargetAmount(config.targetAmount);
  await mkdir(approvalsDir, { recursive: true });

  let state = await readState(statePath);
  const passenger = options.passenger ?? defaultPassenger;

  while (true) {
    if (state.status === "WATCHING") {
      const offers = await provider.searchOffers(config);
      const offer = cheapestValidOffer(offers, config.currency);

      if (offer) {
        state.priceHistory.push({
          checkedAt: new Date().toISOString(),
          offerId: offer.id,
          totalAmount: offer.totalAmount,
          currency: offer.currency
        });

        if (shouldRequestApproval(offer, config.targetAmount, config.currency)) {
          guardrails.assertOfferCanBeBooked(offer, config);
          const approval = await writeApprovalRequest(approvalsDir, offer, state.priceHistory);
          state = {
            status: "PENDING_APPROVAL",
            priceHistory: state.priceHistory,
            approvalId: approval.id
          };
          await writeState(statePath, state);
          console.log(`Approval requested: ${approval.id}`);
          console.log(approval.summary);
        } else {
          await writeState(statePath, state);
        }
      }
    } else if (state.status === "PENDING_APPROVAL" && state.approvalId) {
      const approval = await readApproval(approvalsDir, state.approvalId);

      if (approval.status === "approved") {
        try {
          const order = await guardrails.createApprovedOrder(
            provider,
            approval.offer,
            passenger,
            approval.approvalToken ?? "",
            config
          );
          state = {
            status: "BOOKED",
            priceHistory: state.priceHistory,
            approvalId: state.approvalId,
            order
          };
          await writeState(statePath, state);
          console.log(`Booked order ${order.id}`);
          return state;
        } catch (error) {
          state = {
            status: "EXPIRED",
            priceHistory: state.priceHistory,
            approvalId: state.approvalId,
            reason: error instanceof Error ? error.message : String(error)
          };
          await writeState(statePath, state);
          return state;
        }
      }

      if (approval.status === "denied") {
        state = {
          status: "EXPIRED",
          priceHistory: state.priceHistory,
          approvalId: state.approvalId,
          reason: "Approval denied."
        };
        await writeState(statePath, state);
        return state;
      }

      if (Date.parse(approval.offer.expiresAt) <= Date.now()) {
        state = {
          status: "EXPIRED",
          priceHistory: state.priceHistory,
          approvalId: state.approvalId,
          reason: "Pending offer expired."
        };
        await writeState(statePath, state);
        return state;
      }
    } else {
      return state;
    }

    if (options.once) {
      return state;
    }

    await sleep(config.pollSeconds * 1000);
  }
}

export async function approve(id: string, approvalsDir = "approvals"): Promise<void> {
  const approval = await readApproval(approvalsDir, id);
  approval.status = "approved";
  approval.approvalToken = `approval-${id}`;
  await writeApproval(approvalsDir, approval);
}

export async function deny(id: string, approvalsDir = "approvals"): Promise<void> {
  const approval = await readApproval(approvalsDir, id);
  approval.status = "denied";
  await writeApproval(approvalsDir, approval);
}

export async function readStatus(paths: WatchPaths = {}): Promise<{ state: WatchState; approvals: ApprovalRequest[] }> {
  const approvalsDir = paths.approvalsDir ?? "approvals";
  const state = await readState(paths.statePath ?? "fare-watch-state.json");
  const approvals = existsSync(approvalsDir) ? await readApprovals(approvalsDir) : [];
  return { state, approvals };
}

async function writeApprovalRequest(
  approvalsDir: string,
  offer: Offer,
  priceHistory: PriceHistoryEntry[]
): Promise<ApprovalRequest> {
  const id = `${Date.now()}-${offer.id}`.replace(/[^a-zA-Z0-9_.-]/g, "-");
  const summary = `${offer.route} on ${offer.departDate}, ${offer.cabin}, ${offer.totalAmount} ${offer.currency}, refundable: ${offer.refundable}`;
  const approval: ApprovalRequest = {
    id,
    status: "pending",
    summary,
    offer,
    priceHistory,
    createdAt: new Date().toISOString()
  };
  await writeApproval(approvalsDir, approval);
  return approval;
}

async function readApprovals(approvalsDir: string): Promise<ApprovalRequest[]> {
  const files = await readdir(approvalsDir);
  const approvals = await Promise.all(
    files
      .filter((file) => file.endsWith(".json"))
      .map(async (file) => JSON.parse(await readFile(join(approvalsDir, file), "utf8")) as ApprovalRequest)
  );
  return approvals.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function readApproval(approvalsDir: string, id: string): Promise<ApprovalRequest> {
  const path = join(approvalsDir, `pending-${id}.json`);
  return JSON.parse(await readFile(path, "utf8")) as ApprovalRequest;
}

async function writeApproval(approvalsDir: string, approval: ApprovalRequest): Promise<void> {
  await mkdir(approvalsDir, { recursive: true });
  const path = join(approvalsDir, `pending-${approval.id}.json`);
  const tempPath = `${path}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(approval, null, 2)}\n`);
  await rename(tempPath, path);
}

async function readState(statePath: string): Promise<WatchState> {
  if (!existsSync(statePath)) {
    return { status: "WATCHING", priceHistory: [] };
  }
  return JSON.parse(await readFile(statePath, "utf8")) as WatchState;
}

async function writeState(statePath: string, state: WatchState): Promise<void> {
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
