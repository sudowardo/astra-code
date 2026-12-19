import {
  isListedThreadLineage,
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type OrchestrationV2OlderSettledCursor,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type UsageModelFilter,
  type UsageModelSelector,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as DateTime from "effect/DateTime";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "../components/usage/usageProviders";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSnapshotAtom } from "../state/shell";
import type { threadPricer } from "./threadCost";

const readTurns = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "usage:thread-turns",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});
const readOlder = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "usage:older-threads",
  tag: ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads,
});

export interface ThreadSource {
  environmentId: EnvironmentId;
  providers: UsageProviderKind[];
  filter?: UsageModelFilter | undefined;
}

interface Turn {
  at: number;
  models: readonly string[];
  provider: UsageProviderKind;
  input: number;
  output: number;
  cached: number | undefined;
  written: number | undefined;
  incomplete: boolean;
}

export function usageTurns(
  projection: Pick<OrchestrationV2ThreadProjection, "providerThreads" | "providerTurns">,
  source: ThreadSource,
): Turn[] {
  const providers = new Map(
    projection.providerThreads.map((p) => [
      p.id,
      PROVIDER_ORDER.find((kind) => PROVIDER_PRESENTATION[kind].driverKind === p.driver),
    ]),
  );
  const turns: Turn[] = [];
  for (const turn of projection.providerTurns) {
    const provider = providers.get(turn.providerThreadId);
    const usage = turn.turnTokenUsage;
    if (
      !provider ||
      !source.providers.includes(provider) ||
      turn.status !== "completed" ||
      !turn.completedAt ||
      usage?.localCommand
    )
      continue;
    const at = DateTime.toEpochMillis(turn.completedAt);
    const models = usage?.models?.length ? usage.models : turn.model ? [turn.model] : [];
    const filter = source.filter;
    if (
      filter &&
      models.length &&
      !models.every((model) => {
        const matches = (s: UsageModelSelector) =>
          (!s.provider || s.provider === provider) && s.model === model;
        return (filter.include?.some(matches) ?? true) && !filter.exclude?.some(matches);
      })
    )
      continue;
    // Input already includes cache, and output already includes reasoning.
    if (usage?.usageStatus === "complete" && (!filter || models.length)) {
      turns.push({
        at,
        models,
        provider,
        input: usage.inputTokens,
        output: usage.outputTokens,
        cached: usage.cachedInputTokens,
        written: usage.cacheCreationTokens,
        incomplete: false,
      });
    } else {
      turns.push({
        at,
        provider,
        models: [],
        input: 0,
        output: 0,
        cached: undefined,
        written: undefined,
        incomplete: true,
      });
    }
  }
  return turns;
}

export function threadWindow(range: UsageSummaryInput) {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: range.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const start = range.sinceTime ? Date.parse(range.sinceTime) : null;
  const end = range.untilTime ? Date.parse(range.untilTime) : null;
  const since = (at: number) => (start === null ? day.format(at) >= range.sinceDay : at >= start);
  return {
    since,
    contains: (at: number) =>
      since(at) && (end === null ? day.format(at) <= range.untilDay : at < end),
  };
}

export type ThreadUsageCache = Map<string, { revision: string; turns: Turn[] }>;

export async function loadThreadUsage(
  sources: ThreadSource[],
  range: UsageSummaryInput,
  cache: ThreadUsageCache,
  manual: boolean,
  signal: AbortSignal,
) {
  const window = threadWindow(range);
  const options = { signal, reportFailure: false };
  type Candidate = {
    source: ThreadSource;
    thread: OrchestrationV2ThreadShell;
    project: string;
    revision: string;
  };
  const candidates = new Map<string, Candidate>();
  const results = new Map<string, Turn[]>();
  let failed = false;
  for (const source of sources) {
    const { environmentId } = source;
    const snapshot = appAtomRegistry.get(environmentSnapshotAtom(environmentId));
    if (!snapshot) {
      failed = true;
      continue;
    }
    const projects = new Map(snapshot.projects.map((p) => [p.id, p.title]));
    const add = (thread: OrchestrationV2ThreadShell) => {
      const updated = DateTime.toEpochMillis(thread.updatedAt);
      if (!isListedThreadLineage(thread.lineage) || !window.since(updated)) return;
      const key = JSON.stringify([environmentId, thread.id]);
      if (candidates.has(key)) return;
      const revision = JSON.stringify([updated, source.providers, source.filter]);
      candidates.set(key, {
        source,
        thread,
        project: projects.get(thread.projectId) ?? "",
        revision,
      });
      const cached = cache.get(key);
      if (cached?.revision === revision) results.set(key, cached.turns);
    };
    snapshot.threads.forEach(add);
    snapshot.archivedThreads.forEach(add);
    const cut = snapshot.olderSettled;
    if (!cut || !cut.counts.some((c) => c.count > 0) || !window.since(Date.parse(cut.before)))
      continue;
    // The shell can omit settled conversations. Never page through them on dashboard mount.
    if (!manual) return { status: "manual" } as const;
    let before: OrchestrationV2OlderSettledCursor = { settledAt: cut.before };
    while (!signal.aborted) {
      const page = await runAtomCommand(
        appAtomRegistry,
        readOlder,
        {
          environmentId,
          input: {
            before,
            limit: 50,
            compactShell: true,
            compactIds: true,
          },
        },
        options,
      );
      if (page._tag === "Failure") {
        failed = true;
        break;
      }
      page.value.threads.forEach(add);
      const last = page.value.threads.at(-1);
      if (
        page.value.threads.length < 50 ||
        !last?.settledAt ||
        !window.since(DateTime.toEpochMillis(last.settledAt))
      )
        break;
      before = { settledAt: DateTime.formatIso(last.settledAt), threadId: last.id };
    }
  }
  const pending = [...candidates].filter(([key]) => !results.has(key));
  if (!manual && pending.length > 12) return { status: "manual" } as const;
  const queue = pending.values();
  async function worker() {
    for (const [key, { thread, source, revision }] of queue) {
      if (signal.aborted) return;
      const result = await runAtomCommand(
        appAtomRegistry,
        readTurns,
        {
          environmentId: source.environmentId,
          input: { threadId: thread.id, fields: ["providerThreads", "providerTurns"] },
        },
        options,
      );
      if (signal.aborted) return;
      if (result._tag === "Failure") {
        failed = true;
        continue;
      }
      const turns = usageTurns(result.value, source);
      results.set(key, turns);
      cache.set(key, { revision, turns });
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
  const rows = [...candidates].map(([key, { thread, source, project }]) => ({
    key,
    project,
    title: thread.title,
    threadId: thread.id,
    environmentId: source.environmentId,
    turns: results.get(key)?.filter((turn) => window.contains(turn.at)) ?? [],
  }));
  return { status: "ready", rows, failed } as const;
}

export type ThreadResult = Awaited<ReturnType<typeof loadThreadUsage>>;

export function rankThreads(
  result: Extract<ThreadResult, { status: "ready" }>,
  hidden: ReadonlySet<UsageProviderKind>,
  prices: ReadonlyMap<EnvironmentId, ReturnType<typeof threadPricer>>,
) {
  let incomplete = false;
  const rows = result.rows.flatMap(({ turns, ...thread }) => {
    const agents = new Set<UsageProviderKind>();
    const lastUsed = new Map<string, number>();
    const price = prices.get(thread.environmentId);
    let costUsd: number | null = 0;
    let input = 0,
      output = 0;
    for (const turn of turns) {
      if (hidden.has(turn.provider)) continue;
      if (turn.incomplete) {
        incomplete = true;
        costUsd = null;
        continue;
      }
      if (costUsd !== null) {
        const estimate = price?.(turn);
        costUsd = estimate == null ? null : costUsd + estimate;
      }
      agents.add(turn.provider);
      for (const model of turn.models) {
        lastUsed.set(model, Math.max(turn.at, lastUsed.get(model) ?? 0));
      }
      input += turn.input;
      output += turn.output;
    }
    return input + output
      ? [
          {
            ...thread,
            agents: [...agents],
            models: [...lastUsed].sort((a, b) => b[1] - a[1]).map(([model]) => model),
            input,
            output,
            total: input + output,
            costUsd,
          },
        ]
      : [];
  });
  return { incomplete, rows: rows.sort((a, b) => b.total - a.total).slice(0, 10) };
}
