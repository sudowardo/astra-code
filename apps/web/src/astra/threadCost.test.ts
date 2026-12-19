import { UsageDay, type UsageBucket } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { threadPricer } from "./threadCost";

const bucket: UsageBucket = {
  day: UsageDay.make("2026-12-01"),
  provider: "codex",
  model: "example",
  totals: {
    uncachedInputTokens: 100,
    cachedInputTokens: 200,
    cacheCreationTokens: 50,
    outputTokens: 100,
    reasoningTokens: 40,
  },
  costUsd: 8,
  categoryCostUsd: { input: 1, cacheRead: 1, cacheWrite: 2, output: 4 },
  costSource: "modelPriced",
  cacheSavingsUsd: 1,
  records: 1,
  unpricedRecords: 0,
  sessions: 1,
};
const turn = {
  provider: bucket.provider,
  models: [bucket.model],
  input: 160,
  cached: 100,
  written: 10,
  output: 25,
};

it("weights prices by category volume and never bills cache or reasoning twice", () => {
  const price = threadPricer([
    bucket,
    {
      ...bucket,
      day: UsageDay.make("2026-12-02"),
      totals: { ...bucket.totals, uncachedInputTokens: 300 },
      categoryCostUsd: { input: 7, cacheRead: 1, cacheWrite: 2, output: 4 },
      costUsd: 14,
    },
    { ...bucket, provider: "claude" },
    { ...bucket, model: "other" },
  ]);
  // 50 uncached, 100 reads, 10 writes and 25 output.
  expect(price(turn)).toBeCloseTo(1 + 0.5 + 0.4 + 1);
});

it("does not invent a price when a turn or its rates cannot be split", () => {
  const price = threadPricer([bucket]);
  expect(price({ ...turn, models: [] })).toBeNull();
  expect(price({ ...turn, models: ["example", "other"] })).toBeNull();
  expect(price({ ...turn, cached: undefined })).toBeNull();
  expect(price({ ...turn, input: 90 })).toBeNull();
  expect(threadPricer([{ ...bucket, unpricedRecords: 1 }])(turn)).toBeNull();
  expect(threadPricer([{ ...bucket, costUsd: 10 }])(turn)).toBeNull();
  const noReads = threadPricer([
    {
      ...bucket,
      totals: { ...bucket.totals, cachedInputTokens: 0 },
      categoryCostUsd: { input: 1, cacheRead: 0, cacheWrite: 2, output: 4 },
      costUsd: 7,
    },
  ]);
  expect(noReads(turn)).toBeNull();
  expect(noReads({ ...turn, cached: 0 })).toBeCloseTo(2.9);
});
