import { readConfig } from "./config.js";
import { DuffelProvider } from "./providers/duffel.js";
import { MockProvider } from "./providers/mock.js";
import { approve, deny, readStatus, runWatch } from "./watch.js";
import type { FareProvider } from "./provider.js";

async function main(): Promise<void> {
  const [command, id] = process.argv.slice(2);

  if (!command || command === "watch") {
    const config = await readConfig();
    const provider = createProvider(config.provider);
    await runWatch(provider, config);
    return;
  }

  if (command === "approve") {
    requireId(id, "approve");
    await approve(id);
    console.log(`Approved ${id}`);
    return;
  }

  if (command === "deny") {
    requireId(id, "deny");
    await deny(id);
    console.log(`Denied ${id}`);
    return;
  }

  if (command === "status") {
    const status = await readStatus();
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

function createProvider(name: string): FareProvider {
  if (name === "mock") {
    return new MockProvider();
  }

  if (name === "duffel") {
    return new DuffelProvider();
  }

  throw new Error("Provider must be mock or duffel.");
}

function requireId(id: string | undefined, command: string): asserts id is string {
  if (!id) {
    throw new Error(`${command} requires an approval id.`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
