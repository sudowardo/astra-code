import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  USAGE_CONTRACT_VERSION,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { InlineButton } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { UsageTooltip, tooltipTokens } from "../components/usage/UsageTooltip";
import { PROVIDER_PRESENTATION } from "../components/usage/usageProviders";
import { useEnvironmentsWithScope } from "../state/session";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
import { buildThreadRouteParams } from "../threadRoutes";
import { ModelVendorIcon } from "./ModelDistribution";
import { threadPricer } from "./threadCost";
import {
  loadThreadUsage,
  rankThreads,
  type ThreadResult,
  type ThreadSource,
  type ThreadUsageCache,
} from "./threadUsage";

interface Props {
  cache: ThreadUsageCache;
  range: UsageSummaryInput;
  environments: readonly EnvironmentUsageStatus[];
  hidden: ReadonlySet<UsageProviderKind>;
}

export function TopThreads({ range, environments, hidden, cache }: Props) {
  const live = useAtomValue(liveShellEnvironmentIdsAtom);
  const readable = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  const sources: ThreadSource[] = [];
  for (const { environmentId, summary, canReadDiagnostics, error } of environments) {
    if (
      !live.has(environmentId) ||
      !readable.has(environmentId) ||
      !canReadDiagnostics ||
      error ||
      summary?.contractVersion !== USAGE_CONTRACT_VERSION
    )
      continue;
    const providers = [...new Set(summary.buckets.map((b) => b.provider))].sort();
    if (providers.length) sources.push({ environmentId, providers, filter: summary.modelFilter });
  }
  if (!sources.some((s) => s.providers.some((p) => !hidden.has(p)))) return null;
  const key = JSON.stringify([range, sources, environments.map((e) => e.summary?.readAt)]);
  return (
    <ThreadList
      key={key}
      range={range}
      sources={sources}
      hidden={hidden}
      cache={cache}
      environments={environments}
    />
  );
}

function ThreadList({
  range,
  sources,
  hidden,
  cache,
  environments,
}: Props & {
  sources: ThreadSource[];
}) {
  const gt = useGT();
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<ThreadResult | null>(null);
  const load = useEffectEvent((manual: boolean, signal: AbortSignal) =>
    loadThreadUsage(sources, range, cache, manual, signal),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- interrupt the projection reads when the window changes or Usage closes
  useEffect(() => {
    const controller = new AbortController();
    void load(attempt > 0, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    });
    return () => controller.abort();
  }, [attempt]);
  const ranking =
    result?.status === "ready"
      ? rankThreads(
          result,
          hidden,
          new Map(
            environments.flatMap(({ environmentId, summary }) =>
              summary ? [[environmentId, threadPricer(summary.buckets)] as const] : [],
            ),
          ),
        )
      : null;
  const columns =
    "grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_max-content] items-center gap-x-3 gap-y-1 text-right @2xl/threads:grid-cols-[minmax(0,1fr)_13%_19%_3.5rem_3.5rem_6rem] @4xl/threads:gap-x-5";
  return (
    <section
      aria-label={gt`Top threads`}
      aria-busy={!result}
      className="@container/threads space-y-2 pt-2 text-xs tabular-nums"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{gt`Top threads`}</h3>
        <span aria-hidden className="h-px flex-1 bg-border/60" />
        {!result ? (
          <span role="status" className="text-muted-foreground">{gt`Loading threads...`}</span>
        ) : (
          (result.status === "manual" || result.failed) && (
            <InlineButton
              onClick={() => {
                setResult(null);
                setAttempt((n) => n + 1);
              }}
            >
              {result.status === "manual" ? gt`Load threads` : gt`Retry`}
            </InlineButton>
          )
        )}
      </div>
      {result?.status === "ready" && result.failed && (
        <p role="alert" className="text-warning">{gt`Some threads could not be loaded.`}</p>
      )}
      {ranking?.incomplete && (
        <p className="text-muted-foreground">{gt`Some turns have no token counts and are excluded.`}</p>
      )}
      {ranking && ranking.rows.length > 0 ? (
        <div>
          <div className={`${columns} pb-1 text-muted-foreground @max-2xl/threads:hidden`}>
            <span />
            <span />
            <span className="text-left">{gt`Model`}</span>
            <span>{gt`Input`}</span>
            <span>{gt`Output`}</span>
            <span>{gt`Cost`}</span>
          </div>
          {ranking.rows.map((row) => (
            <SharedTooltipTrigger
              key={row.key}
              label={
                <UsageTooltip
                  title={row.title || gt`Untitled thread`}
                  value={tooltipTokens(row.total)}
                  rows={[
                    [gt`Input`, tooltipTokens(row.input)],
                    [gt`Output`, tooltipTokens(row.output)],
                    [
                      gt`API estimate`,
                      row.costUsd === null ? gt`Unavailable` : `~${formatUsd(row.costUsd, locale)}`,
                    ],
                  ]}
                >
                  <div>
                    {[row.project, ...row.agents.map((p) => PROVIDER_PRESENTATION[p].label)]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {row.models.length > 0 && (
                    <div className="max-w-xs wrap-anywhere">{row.models.join(", ")}</div>
                  )}
                </UsageTooltip>
              }
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(row)}
                  preload={false}
                  className={`${columns} py-2 hover:bg-muted/40 focus-visible:outline-ring @2xl/threads:py-1.5`}
                />
              }
            >
              <span className="col-span-2 flex min-w-0 items-center gap-2 text-left @2xl/threads:col-span-1">
                {row.agents.map((agent) => {
                  const { driverKind, label } = PROVIDER_PRESENTATION[agent];
                  return (
                    <ProviderInstanceIcon
                      key={agent}
                      driverKind={driverKind}
                      displayName={label}
                      iconClassName="size-3.5 shrink-0"
                    />
                  );
                })}
                <span className="truncate">{row.title || gt`Untitled thread`}</span>
              </span>
              <span className="truncate text-left text-muted-foreground @max-2xl/threads:ps-5.5">
                {row.project}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-left text-muted-foreground">
                {row.models[0] ? (
                  <>
                    <ModelVendorIcon model={row.models[0]} />
                    <span className="truncate">{row.models[0]}</span>
                    {row.models.length > 1 && <span>+{row.models.length - 1}</span>}
                  </>
                ) : (
                  "-"
                )}
              </span>
              <span className="hidden @2xl/threads:block">{formatTokens(row.input, locale)}</span>
              <span className="hidden @2xl/threads:block">{formatTokens(row.output, locale)}</span>
              <span className="@max-2xl/threads:col-start-3 @max-2xl/threads:row-start-1">
                {row.costUsd === null ? (
                  <span aria-label={gt`Unavailable`}>{"\u2013"}</span>
                ) : (
                  `~${formatUsd(row.costUsd, locale)}`
                )}
              </span>
            </SharedTooltipTrigger>
          ))}
        </div>
      ) : (
        result?.status === "ready" &&
        !result.failed && (
          <p className="text-muted-foreground">{gt`No threads with reported tokens in this period.`}</p>
        )
      )}
    </section>
  );
}
