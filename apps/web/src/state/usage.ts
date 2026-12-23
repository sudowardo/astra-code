import { useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  AuthDiagnosticsReadScope,
  USAGE_CONTRACT_VERSION,
  UsageDay,
  type EnvironmentId,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import {
  refreshUsage,
  usageSummaryInput,
  withoutUsageProviders,
} from "@t3tools/client-runtime/state/usage";
import {
  resolveUsageAccess,
  unansweredUsageAccessRequests,
} from "@t3tools/client-runtime/state/usage-access";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, mSource, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { makeWindow } from "@t3tools/shared/usageFormat";
import {
  mergeAnsweredUsage,
  selectEnvironmentUsage,
  type EnvironmentUsageStatus,
} from "@t3tools/client-runtime/state/usage-selection";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "./session";

const usageByWindowAtom = Atom.family((windowKey: string) =>
  Atom.make((get): readonly EnvironmentUsageStatus[] => {
    const input = JSON.parse(windowKey) as UsageSummaryInput;
    const presentations = get(environmentPresentations.presentationsAtom);

    const statuses: EnvironmentUsageStatus[] = [];
    for (const [environmentId, presentation] of presentations) {
      const isConnected = presentation.connection.phase === "connected";
      const sessionResult = get(environmentSession.sessionStateAtom(environmentId));
      const access = resolveUsageAccess(
        {
          connectionPhase: presentation.connection.phase,
          session: AsyncResult.getOrElse(sessionResult, () => null),
          hasSessionError: sessionResult._tag === "Failure",
        },
        mSource,
      );
      if (!access.canReadDiagnostics) {
        statuses.push({
          environmentId,
          label: presentation.entry.target.label,
          pinned: presentation.entry.pinned === true,
          isConnected,
          ...access,
          accessRequests: [],
          summary: null,
        });
        continue;
      }
      const result = get(
        serverEnvironment.usageSummary({
          environmentId,
          input: usageSummaryInput(
            input,
            get(serverEnvironment.usageModelFilterAtom(environmentId)),
          ),
        }),
      );
      const summary = AsyncResult.getOrElse(result, () => null);
      statuses.push({
        environmentId,
        label: presentation.entry.target.label,
        pinned: presentation.entry.pinned === true,
        isPending: result.waiting,
        canReadDiagnostics: true,
        accessRequests:
          (summary?.accessRequests?.length ?? 0) === 0
            ? []
            : unansweredUsageAccessRequests({
                canAnswer: sessionHasScope(sessionResult, AuthProvidersManageScope),
                summary,
                config: get(serverEnvironment.configValueAtom(environmentId)),
              }),
        isConnected,
        error: result._tag === "Failure" ? msg("This environment could not report usage.") : null,
        summary,
      });
    }
    return statuses;
  }).pipe(Atom.withLabel(`web-usage:window:${windowKey}`)),
);

export interface UsageView {
  readonly merged: MergedUsage;
  readonly previous: MergedUsage | null;
  readonly comparing: boolean;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly isPending: boolean;
  readonly shown: {
    readonly window: UsageSummaryInput;
    readonly merged: MergedUsage;
    readonly environments: readonly EnvironmentUsageStatus[];
  } | null;
  readonly isPartial: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

function sameSet<T>(a: ReadonlySet<T> | null, b: ReadonlySet<T> | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

const noComparison = Atom.make<readonly EnvironmentUsageStatus[]>([]);

function comparisonRange(input: UsageSummaryInput) {
  if (input.resolution === "hour") {
    return input.sinceTime ? makeWindow(1, new Date(input.sinceTime), "hour") : null;
  }
  // Shift calendar dates in UTC so a DST change cannot overlap the two windows.
  const start = Date.parse(input.sinceDay);
  const daysMs = Date.parse(input.untilDay) - start + 86_400_000;
  return {
    ...input,
    sinceDay: UsageDay.make(new Date(start - daysMs).toISOString().slice(0, 10)),
    untilDay: UsageDay.make(new Date(start - 86_400_000).toISOString().slice(0, 10)),
  };
}

export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  hiddenProviders: ReadonlySet<UsageProviderKind> = NO_HIDDEN_PROVIDERS,
  compare = false,
): UsageView {
  const windowKey = JSON.stringify({
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    timeZone: input.timeZone,
    resolution: input.resolution,
    sinceTime: input.sinceTime,
    untilTime: input.untilTime,
  });
  const atom = usageByWindowAtom(windowKey);
  const marked = useAtomValue(atom);
  // Session counts are distinct over the full request, not additive across buckets.
  const priorWindow =
    compare &&
    marked.some((env) => env.summary !== null) &&
    marked.every((env) => !env.isPending || env.summary !== null)
      ? comparisonRange(input)
      : null;
  const priorEnvironments = useAtomValue(
    priorWindow ? usageByWindowAtom(JSON.stringify(priorWindow)) : noComparison,
  );
  const m = useMessages();
  const locale = useLocale();
  const derive = () => {
    const selection = selectEnvironmentUsage(
      marked.map((environment) =>
        environment.error === null ? environment : { ...environment, error: m(environment.error) },
      ),
      selectedEnvironmentIds,
      hiddenProviders,
    );
    const prior =
      selectedEnvironmentIds === null
        ? priorEnvironments
        : priorEnvironments.filter((env) => selectedEnvironmentIds.has(env.environmentId));
    const comparable =
      prior.length > 0 &&
      prior.length === selection.selectedEnvironments.length &&
      [...selection.selectedEnvironments, ...prior].every(
        (env) =>
          env.summary?.contractVersion === USAGE_CONTRACT_VERSION &&
          !env.error &&
          !env.summary.sources.some(
            (source) =>
              !hiddenProviders.has(source.fingerprint.provider) &&
              (source.refreshing || source.status === "failed" || source.status === "partial"),
          ),
      );
    return {
      marked,
      priorEnvironments,
      locale,
      comparing: prior.some((env) => env.isPending),
      previous: comparable
        ? mergeAnsweredUsage(withoutUsageProviders(prior, hiddenProviders))
        : null,
      ...selection,
    };
  };
  // Identity-based render sync needs a derivation retained by inputs across renders.
  const [derived, setDerived] = useState(derive);
  let current = derived;
  if (
    derived.marked !== marked ||
    derived.priorEnvironments !== priorEnvironments ||
    derived.locale !== locale ||
    !sameSet(derived.selectedEnvironmentIds, selectedEnvironmentIds) ||
    !sameSet(derived.hiddenProviders, hiddenProviders)
  ) {
    current = derive();
    setDerived(current);
  }
  const { environments, selectedEnvironments, merged } = current;

  const refresh = async (nextInput = input) => {
    const environmentIds = selectedEnvironments
      .filter(
        (environment) =>
          environment.canReadDiagnostics &&
          readEnvironmentScope(environment.environmentId, AuthDiagnosticsReadScope),
      )
      .map(({ environmentId }) => environmentId);
    await refreshUsage({
      registry: appAtomRegistry,
      server: serverEnvironment,
      presentations: environmentPresentations,
      environmentIds,
      input: nextInput,
    });
    const prior = compare ? comparisonRange(nextInput) : null;
    if (!prior) return;
    for (const environmentId of environmentIds) {
      appAtomRegistry.refresh(
        serverEnvironment.usageSummary({
          environmentId,
          input: usageSummaryInput(
            prior,
            appAtomRegistry.get(serverEnvironment.usageModelFilterAtom(environmentId)),
          ),
        }),
      );
    }
  };

  const answeredCount = selectedEnvironments.filter(
    (environment) => environment.summary !== null,
  ).length;
  const stillReporting = selectedEnvironments.filter(
    (environment) => environment.summary === null && environment.error === null,
  ).length;
  const isPending = answeredCount === 0 && stillReporting > 0;

  const [lastAnswered, setLastAnswered] = useState<
    | (NonNullable<UsageView["shown"]> & {
        readonly selection: typeof selectedEnvironmentIds;
        readonly hidden: typeof hiddenProviders;
      })
    | null
  >(null);
  if (
    answeredCount > 0 &&
    (lastAnswered?.merged !== merged ||
      lastAnswered.window !== input ||
      !sameSet(lastAnswered.selection, selectedEnvironmentIds) ||
      !sameSet(lastAnswered.hidden, hiddenProviders))
  ) {
    setLastAnswered({
      window: input,
      merged,
      environments: selectedEnvironments,
      selection: selectedEnvironmentIds,
      hidden: hiddenProviders,
    });
  }
  const kept =
    lastAnswered !== null &&
    sameSet(lastAnswered.selection, selectedEnvironmentIds) &&
    sameSet(lastAnswered.hidden, hiddenProviders)
      ? lastAnswered
      : null;
  const fresh = { window: input, merged, environments: selectedEnvironments };
  const shown = isPending ? kept : fresh;

  return {
    merged,
    previous: current.previous,
    comparing: current.comparing,
    environments,
    selectedEnvironments,
    isPending,
    shown,
    isPartial: answeredCount > 0 && stillReporting > 0,
    refresh,
  };
}
