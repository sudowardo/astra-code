import type { UsageBucket, UsageProviderKind } from "@t3tools/contracts";

interface Charge {
  tokens: number;
  usd: number;
}

function cost(charge: Charge, tokens: number) {
  if (!tokens) return 0;
  return charge.tokens ? (tokens * charge.usd) / charge.tokens : null;
}

/** Build once per environment and window, never from the subset of ranked threads. */
export function threadPricer(buckets: readonly UsageBucket[]) {
  const totals = new Map<string, Record<"input" | "read" | "write" | "output", Charge>>();
  for (const bucket of buckets) {
    const { categoryCostUsd: usd, totals: tokens } = bucket;
    if (!usd || bucket.unpricedRecords || bucket.costSource === "unpriced") continue;
    // A provider-reported lump sum cannot be split. Each category rounds to six decimals.
    const accounted = usd.input + usd.cacheRead + usd.cacheWrite + usd.output;
    if (Math.abs(accounted - bucket.costUsd) > 0.0000021) continue;
    const key = `${bucket.provider}:${bucket.model}`;
    let sum = totals.get(key);
    if (!sum) {
      sum = {
        input: { tokens: 0, usd: 0 },
        read: { tokens: 0, usd: 0 },
        write: { tokens: 0, usd: 0 },
        output: { tokens: 0, usd: 0 },
      };
      totals.set(key, sum);
    }
    sum.input.tokens += tokens.uncachedInputTokens;
    sum.input.usd += usd.input;
    sum.read.tokens += tokens.cachedInputTokens;
    sum.read.usd += usd.cacheRead;
    sum.write.tokens += tokens.cacheCreationTokens;
    sum.write.usd += usd.cacheWrite;
    sum.output.tokens += tokens.outputTokens;
    sum.output.usd += usd.output;
  }
  return (turn: {
    provider: UsageProviderKind;
    models: readonly string[];
    input: number;
    output: number;
    cached: number | undefined;
    written: number | undefined;
  }): number | null => {
    if (!turn.input && !turn.output) return 0;
    if (turn.models.length !== 1) return null;
    const sum = totals.get(`${turn.provider}:${turn.models[0]}`);
    if (!sum) return null;
    const cached = turn.input ? turn.cached : 0;
    const written = turn.input ? turn.written : 0;
    if (cached === undefined || written === undefined || cached + written > turn.input) return null;
    const input = cost(sum.input, turn.input - cached - written);
    const read = cost(sum.read, cached);
    const write = cost(sum.write, written);
    const output = cost(sum.output, turn.output);
    if (input === null || read === null || write === null || output === null) return null;
    return input + read + write + output;
  };
}
