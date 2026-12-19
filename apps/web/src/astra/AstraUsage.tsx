import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useState } from "react";
import { T, Var, useGT, useLocale } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import {
  formatCount,
  formatDateTimeShort,
  formatDayShort,
  formatPercent,
  formatTokens,
  formatUsd,
} from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, type MergedUsage } from "@t3tools/shared/usageMerge";
import type { UsageProviderKind } from "@t3tools/contracts";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { Badge } from "../components/ui/badge";
import { InlineButton } from "../components/ui/button";
import {
  breakdownHourLabel,
  sortModelsByTokens,
  tokenTypeSegments,
  costTypeSegments,
  speedCostSegments,
} from "../components/usage/usageBreakdown";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "../components/usage/usageProviders";

import { UsageShareBar } from "../components/usage/UsageShareBar";
import { UsageTooltip, tooltipTokens } from "../components/usage/UsageTooltip";
import { SpeedPremium } from "../components/usage/UsageModelDialog";
import { ModelDistribution, modelVendor, vendorColor, type ModelVendor } from "./ModelDistribution";
import { AgentRanking } from "./AgentRanking";

export type UsageChart = "tokens" | "cost";

function chartCeiling(max: number, cost: boolean) {
  if (!max) return 1;
  const interval = Math.max(max / 4, cost ? 0.01 : 1);
  const magnitude = Math.max(cost ? 0.01 : 1, 10 ** Math.floor(Math.log10(interval)) / 2);
  return 4 * magnitude * Math.ceil(interval / magnitude);
}

function ComparisonLine({ values, scale }: { values: readonly (number | null)[]; scale: number }) {
  const path = values
    .map((value, index) => {
      if (value === null) return "";
      const x = (100 * (index + 0.5)) / values.length;
      const y = 100 * (1 - value / scale);
      return `${values[index - 1] == null ? "M" : "L"}${x} ${y}`;
    })
    .join(" ");
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      fill="none"
      strokeLinejoin="round"
    >
      <path
        d={path}
        stroke="var(--background)"
        strokeWidth="3.5"
        strokeDasharray="5 3"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={path}
        stroke="var(--foreground)"
        strokeWidth="1.5"
        strokeDasharray="5 3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function periodMap(usage: MergedUsage | null, hourly: boolean) {
  return hourly
    ? new Map(usage?.hourly.map((t) => [t.hourStart, t]))
    : new Map(usage?.daily.map((t) => [t.day, t]));
}

function previousKey(key: string, hourly: boolean, count: number) {
  const date = new Date(Date.parse(key) - count * (hourly ? 3600000 : 86400000)).toISOString();
  return hourly ? date : date.slice(0, 10);
}

function cacheRate(total: number, output: number, cached: number) {
  return total > output ? cached / (total - output) : null;
}

function MetricBars({ values }: { values: readonly number[] }) {
  const peak = Math.max(0, ...values);
  if (!peak) return null;
  const path = values
    .map((value, i) => (value > 0 ? `M${i + 0.5} 32v-${Math.max(1, (32 * value) / peak)}` : ""))
    .join(" ");
  return (
    <svg
      aria-hidden
      className="mt-auto h-6 w-full opacity-50"
      viewBox={`0 0 ${values.length} 32`}
      preserveAspectRatio="none"
    >
      <path d={path} stroke="currentColor" strokeWidth={values.length > 30 ? 0.7 : 0.8} />
    </svg>
  );
}

export function AstraUsage({
  merged,
  previous,
  chart,
  onChartChange,
  compareHours,
  comparing,
  onCompareHours,
  onSelectProvider,
  isolatedProvider,
  days,
  hours,
  timeZone,
  hour12,
  onSelectModel,
}: {
  merged: MergedUsage;
  previous: MergedUsage | null;
  chart: UsageChart;
  onChartChange: (chart: UsageChart) => void;
  compareHours: boolean;
  comparing: boolean;
  onCompareHours: () => void;
  onSelectProvider: (provider: UsageProviderKind) => void;
  isolatedProvider: boolean;
  days: readonly string[];
  hours: readonly string[];
  timeZone: string;
  hour12: boolean;
  onSelectModel: (key: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [vendor, setVendor] = useState<ModelVendor | null>(null);
  const [highlight, setHighlight] = useState<UsageProviderKind | null>(null);
  const [compareDays, setCompareDays] = useState(false);
  const hourly = hours.length > 0;
  const periods = hourly ? hours : days;
  const tokens = (n: number) => formatTokens(n, locale);
  const usd = (n: number) => formatUsd(n, locale);
  const formatChange = new Intl.NumberFormat(locale, {
    style: "percent",
    signDisplay: "exceptZero",
    maximumFractionDigits: 1,
  });
  const delta = (amount: number, prior: number | undefined) =>
    prior ? (amount - prior) / prior : null;
  const input = merged.totalTokens - merged.outputTokens;
  const cache = cacheRate(merged.totalTokens, merged.outputTokens, merged.cachedInputTokens);
  const unpriced = merged.costQuality.unpricedShare;
  const priced = unpriced === 0 && previous?.costQuality.unpricedShare === 0;
  const comparingPeriods = hourly ? compareHours : compareDays;
  const canCompare = (hourly || days.length !== 90) && (chart !== "cost" || unpriced === 0);
  const overlay =
    canCompare && comparingPeriods && previous !== null && (chart !== "cost" || priced);
  const current = periodMap(merged, hourly);
  const field = chart === "cost" ? "costUsd" : "totalTokens";
  const providers = PROVIDER_ORDER.filter((provider) =>
    merged.providers.some((p) => p.provider === provider && p[field] > 0),
  );
  const activeProvider = highlight && providers.includes(highlight) ? highlight : null;
  const filterProvider = (provider: UsageProviderKind) => {
    setHighlight(null);
    setVendor(null);
    onSelectProvider(provider);
  };
  const prior = periodMap(overlay ? previous : null, hourly);
  const unavailable = gt`Unavailable`;
  const percent = (value: number | null) =>
    value === null ? unavailable : formatPercent(value, 0, locale);
  const valueOf = (t: ReturnType<typeof current.get>) => {
    if (chart === "cost") return unpriced > 0 && !t?.costUsd ? null : (t?.costUsd ?? 0);
    return t?.totalTokens ?? 0;
  };
  const format = (value: number | null) =>
    value === null ? unavailable : chart === "cost" ? usd(value) : tokens(value);
  const count = (n: number) => formatCount(n, locale);
  const tipValue = (value: number | null) =>
    value === null ? unavailable : chart === "cost" ? usd(value) : tooltipTokens(value);
  type Detail = [string, string, "secondary"?];
  const cacheRows = (amount: number, cached: number, writes: number) => {
    const rows: Detail[] = [];
    if (amount > 0) {
      rows.push([gt`Cached input`, formatPercent(cached / amount, 1, locale), "secondary"]);
      if (cached || writes)
        rows.push([gt`Uncached input`, tooltipTokens(amount - cached - writes), "secondary"]);
      if (writes) rows.push([gt`Cache write`, tooltipTokens(writes), "secondary"]);
    }
    return rows;
  };
  const reasoningRows = (amount: number): Detail[] =>
    amount ? [[gt`Reasoning`, tooltipTokens(amount), "secondary"]] : [];
  const points = periods.map((key) => {
    const t = current.get(key);
    const total = t?.totalTokens ?? 0;
    const output = t?.outputTokens ?? 0;
    const label = hourly
      ? breakdownHourLabel(key, hours, timeZone, hour12, locale)
      : formatDayShort(key, locale);
    const dateLabel = (date: string) =>
      hourly ? formatDateTimeShort(date, timeZone, hour12, locale) : formatDayShort(date, locale);
    const previousDate = previousKey(key, hourly, periods.length);
    const before = overlay ? valueOf(prior.get(previousDate)) : null;
    const value = valueOf(t);
    const details: [Detail, ...Detail[]] = [
      [chart === "cost" ? gt`API estimate` : gt`Total tokens`, tipValue(value)],
      [gt`Input`, tooltipTokens(total - output)],
      ...cacheRows(total - output, t?.cachedInputTokens ?? 0, t?.cacheCreationTokens ?? 0),
      [gt`Output`, tooltipTokens(output)],
    ];
    if (overlay) details.push([dateLabel(previousDate), tipValue(before)]);
    const segments = value
      ? providers.flatMap((provider) => {
          const amount = t?.byProvider.get(provider)?.[field];
          if (!amount) return [];
          const share = amount / value;
          const name = PROVIDER_PRESENTATION[provider].label;
          return [
            {
              provider,
              name,
              share,
              color: PROVIDER_PRESENTATION[provider].color,
              detail: share === 1 ? percent(share) : `${tipValue(amount)} · ${percent(share)}`,
            },
          ];
        })
      : [];
    return {
      key,
      label,
      total,
      output,
      input: total - output,
      cost: t?.costUsd ?? 0,
      value,
      before,
      title: dateLabel(key),
      details,
      segments,
    };
  });
  const peak = points.reduce(
    (best, p) => ((p.value ?? 0) > (best?.value ?? 0) ? p : best),
    points[0],
  );
  const scale = chartCeiling(
    Math.max(...points.map((p) => Math.max(p.value ?? 0, p.before ?? 0))),
    chart === "cost",
  );
  const height = (value: number | null) => ({
    height: `${(100 * (value ?? 0)) / scale}%`,
    minHeight: value ? 1 : 0,
  });
  const ranked = sortModelsByTokens(merged.models);
  const models = vendor ? ranked.filter((m) => modelVendor(m.model) === vendor) : ranked;
  if (vendor && !models.length) setVendor(null);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const compactActivity = !hourly && days.length <= 7;
  const offset = hourly ? 0 : (new Date(days[0] + "T00:00:00Z").getUTCDay() + 6) % 7;
  const maxActivity = Math.max(...points.map((p) => p.total));
  const activityColor = (total: number) =>
    total && maxActivity
      ? `color-mix(in srgb,var(--usage-accent) ${12 + 88 * Math.sqrt(total / maxActivity)}%,var(--muted))`
      : undefined;
  const activity = (
    <>
      <div className="space-y-2">
        {!hourly && (
          <div className="grid grid-cols-7 text-center text-2xs text-muted-foreground">
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i}>
                {weekday.format(Date.UTC(2024, 0, i + 1 + (compactActivity ? offset : 0)))}
              </span>
            ))}
          </div>
        )}
        <div
          className={
            hourly ? "grid grid-cols-6 gap-1 @sm/activity:grid-cols-12" : "grid grid-cols-7 gap-1"
          }
        >
          {points.map((p, i) => (
            <SharedTooltipTrigger
              key={p.key}
              label={<UsageTooltip title={p.title} value={tooltipTokens(p.total)} />}
              render={
                <div
                  role="img"
                  aria-label={`${p.label} · ${gt`Total tokens`} · ${formatCount(p.total, locale)}`}
                  className={`rounded-sm bg-muted hover:ring-1 hover:ring-foreground ${days.length > 30 ? "h-2.5" : "h-5"}`}
                  style={{
                    gridColumn: !hourly && !compactActivity && i === 0 ? offset + 1 : undefined,
                    backgroundColor: activityColor(p.total),
                  }}
                />
              }
            />
          ))}
        </div>
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{points[0]?.label}</span>
        <span>{points.at(-1)?.label}</span>
      </div>
    </>
  );
  const active = points.filter((p) => p.total > 0).length;
  const activityLabel = hourly ? gt`Active hours` : gt`Active days`;
  const activityMetric = hourly ? gt`Tokens by hour` : gt`Tokens by day`;
  const activitySummary = `${activityLabel} · ${active}/${periods.length}`;
  const totalChange = delta(merged.totalTokens, previous?.totalTokens);
  const metrics = [
    {
      id: "input",
      target: null,
      label: gt`Input`,
      amount: tokens(input),
      subtitle: cache === null ? null : `${gt`Cached input`} · ${percent(cache)}`,
      change: delta(input, previous ? previous.totalTokens - previous.outputTokens : undefined),
      details: [
        [gt`Input`, tooltipTokens(input)],
        ...cacheRows(input, merged.cachedInputTokens, merged.cacheCreationTokens),
        [
          gt`Cache savings`,
          unpriced === 1 ? gt`Unpriced` : usd(merged.costQuality.cacheSavingsUsd),
        ],
      ],
    },
    {
      id: "output",
      target: null,
      label: gt`Output`,
      amount: tokens(merged.outputTokens),
      subtitle: `${hourly ? gt`Hourly average` : gt`Daily average`} · ${tokens(merged.outputTokens / periods.length)}`,
      change: delta(merged.outputTokens, previous?.outputTokens),
      details: [
        [gt`Output`, tooltipTokens(merged.outputTokens)],
        ...reasoningRows(merged.reasoningTokens),
      ],
    },
    {
      id: "sessions",
      target: null,
      label: gt`Sessions`,
      amount: count(merged.sessions),
      subtitle: activitySummary,
      change: delta(merged.sessions, previous?.sessions),
      details: [
        [gt`Sessions`, count(merged.sessions)],
        ...merged.providers.map(
          (p) => [PROVIDER_PRESENTATION[p.provider].label, count(p.sessions)] as const,
        ),
        [gt`Activity`, activityMetric],
      ],
    },
    {
      id: "cost",
      target: "cost",
      label: gt`API estimate`,
      amount: unpriced === 1 ? gt`Unpriced` : usd(merged.costUsd),
      subtitle:
        unpriced === 1 ? null : `${gt`Cache savings`} · ${usd(merged.costQuality.cacheSavingsUsd)}`,
      change: priced ? delta(merged.costUsd, previous.costUsd) : null,
      details:
        unpriced === 1
          ? ([[gt`API estimate`, gt`Unpriced`]] as const)
          : ([
              [gt`API estimate`, usd(merged.costUsd)],
              [gt`Cache savings`, usd(merged.costQuality.cacheSavingsUsd)],
            ] as const),
    },
  ] as const;
  const cardClass =
    "flex min-w-0 flex-col gap-1 rounded-xl bg-muted/45 px-3 py-2.5 text-start text-xs text-muted-foreground focus-visible:outline-ring @3xl:px-4";
  const title = chart === "cost" ? (hourly ? gt`Hourly cost` : gt`Daily cost`) : activityMetric;
  return (
    <div className="@container space-y-3 text-sm tabular-nums [--usage-accent:var(--color-teal-700)] dark:[--usage-accent:var(--color-teal-300)]">
      <section
        aria-label={gt`Usage metric`}
        className="grid grid-cols-2 gap-2 @2xl:grid-cols-4 @3xl:gap-3"
      >
        {metrics.map(({ id, target, label, amount, subtitle, change, details }) => (
          <SharedTooltipTrigger
            key={id}
            label={
              <UsageTooltip title={label} value={details[0][1]} rows={details.slice(1)}>
                {change !== null && (
                  <div>
                    {gt`Previous period`} · {formatChange.format(change)}
                  </div>
                )}
                {id === "cost" && unpriced > 0 && (
                  <p className="max-w-64">
                    <T>
                      API estimate excludes <Var>{formatPercent(unpriced, 1, locale)}</Var> unpriced
                      records.
                    </T>
                  </p>
                )}
              </UsageTooltip>
            }
            render={
              target === null ? (
                <div role="group" aria-label={label} tabIndex={0} className={cardClass} />
              ) : (
                <button
                  type="button"
                  aria-pressed={chart === target}
                  onClick={() => onChartChange(chart === target ? "tokens" : target)}
                  className={`${cardClass} cursor-pointer hover:bg-muted/80 aria-pressed:text-(--usage-accent)`}
                />
              )
            }
          >
            <span className="flex flex-wrap items-baseline justify-between gap-x-1">
              <span className="inline-flex items-center gap-1">
                {label}
                {id === "cost" && unpriced > 0 && (
                  <CircleAlertIcon aria-label={gt`Unpriced`} className="size-3.5 text-warning" />
                )}
              </span>
              {change !== null && (
                <Badge
                  size="sm"
                  variant={change > 0 ? "success" : change < 0 ? "error" : "secondary"}
                >
                  <span className="sr-only">{gt`Previous period`} · </span>
                  {formatChange.format(change)}
                </Badge>
              )}
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-xl font-medium tracking-tight text-foreground wrap-anywhere @3xl:text-2xl @5xl:text-3xl">
                {amount}
              </span>
              {subtitle && <span className="text-muted-foreground">{subtitle}</span>}
            </span>
            {id === "sessions" ? (
              <span aria-hidden className="mt-auto flex h-6 items-center gap-px opacity-50">
                {points.map((p) => (
                  <span
                    key={p.key}
                    className="h-4 flex-1 rounded-xs bg-muted"
                    style={{ backgroundColor: activityColor(p.total) }}
                  />
                ))}
              </span>
            ) : (
              !(id === "cost" && unpriced === 1) && <MetricBars values={points.map((p) => p[id])} />
            )}
          </SharedTooltipTrigger>
        ))}
      </section>

      <section className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{title}</span>
          <InlineButton
            tone={chart === "tokens" ? "default" : "muted"}
            aria-pressed={chart === "tokens"}
            onClick={() => onChartChange("tokens")}
          >
            {gt`Total tokens`} · {tokens(merged.totalTokens)}
            {totalChange !== null && (
              <span className="ms-1">
                <span className="sr-only">{gt`Previous period`} · </span>
                {formatChange.format(totalChange)}
              </span>
            )}
          </InlineButton>
          {canCompare && (
            <div className="ms-auto flex flex-wrap gap-2 [--inline-button-white-space:normal]">
              {comparingPeriods && !overlay && (comparing ? gt`Loading` : gt`Unavailable`)}
              <InlineButton
                tone="muted"
                aria-pressed={comparingPeriods}
                onClick={hourly ? onCompareHours : () => setCompareDays(!compareDays)}
              >
                <span aria-hidden className="me-1 w-4 border-t-2 border-dashed" />
                {comparingPeriods
                  ? gt`Hide comparison`
                  : hourly
                    ? gt`Compare with previous 24 hours`
                    : gt`Previous period`}
              </InlineButton>
            </div>
          )}
        </div>
        {chart === "cost" && unpriced === 1 ? (
          <p className="py-12 text-center text-muted-foreground">{gt`Unpriced`}</p>
        ) : (
          <>
            <div className="ps-14 @xl:ps-16">
              <div className="relative mt-4 flex h-[clamp(140px,30dvh_-_100px,220px)]">
                {[0, 1, 2, 3, 4].map((tick) => (
                  <div
                    key={tick}
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 border-t border-border/70"
                    style={{ bottom: `${25 * tick}%` }}
                  >
                    <span className="absolute end-full -translate-y-1/2 pe-2 text-2xs whitespace-nowrap text-muted-foreground">
                      {tick ? format((scale * tick) / 4) : 0}
                    </span>
                  </div>
                ))}
                {points.map((p) => (
                  <SharedTooltipTrigger
                    key={p.key}
                    label={
                      <UsageTooltip
                        title={p.title}
                        value={p.details[0][1]}
                        rows={p.details.slice(1)}
                      >
                        {p.segments.map(({ provider, name, color, detail }) => (
                          <div key={provider} className="flex items-center gap-2">
                            <span
                              className="size-2 rounded-xs"
                              style={{ backgroundColor: color }}
                            />
                            {name}
                            <span className="ms-auto text-popover-foreground">{detail}</span>
                          </div>
                        ))}
                      </UsageTooltip>
                    }
                    render={
                      <div
                        role="img"
                        aria-label={[
                          p.title,
                          ...p.details.map(([label, value]) => `${label} ${value}`),
                          ...p.segments.map((s) => `${s.name} ${s.detail}`),
                        ].join(" · ")}
                        className="relative flex min-w-0 flex-1 items-end justify-center hover:bg-muted/50"
                      />
                    }
                  >
                    <div className="flex h-full w-2/3 max-w-14 items-end">
                      <div
                        className="flex flex-1 flex-col-reverse overflow-hidden rounded-t-xs"
                        style={height(p.value)}
                      >
                        {p.segments.map(({ provider, color, share }) => (
                          <span
                            key={provider}
                            style={{
                              height: `${100 * share}%`,
                              backgroundColor: color,
                              opacity: activeProvider && activeProvider !== provider ? 0.2 : 1,
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  </SharedTooltipTrigger>
                ))}
                {overlay && <ComparisonLine values={points.map((p) => p.before)} scale={scale} />}
              </div>
              {compactActivity && (
                <div className="mt-2 hidden text-center text-2xs text-muted-foreground @xl:flex">
                  {points.map((point) => (
                    <span key={point.key} className="flex-1">
                      {point.label}
                    </span>
                  ))}
                </div>
              )}
              <div
                className={`mt-2 flex justify-between text-2xs text-muted-foreground ${compactActivity ? "@xl:hidden" : ""}`}
              >
                <span>{points[0]?.label}</span>
                <span className="hidden @xl:block">
                  {points[Math.floor(points.length / 4)]?.label}
                </span>
                <span>{points[Math.floor(points.length / 2)]?.label}</span>
                <span className="hidden @xl:block">
                  {points[Math.floor((points.length * 3) / 4)]?.label}
                </span>
                <span>{points.at(-1)?.label}</span>
              </div>
            </div>
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          {peak && peak.value !== null && peak.value > 0 && (
            <span>
              {gt`Peak`} · {peak.label} · {format(peak.value)}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {providers.map((provider) => (
              <button
                key={provider}
                type="button"
                aria-pressed={isolatedProvider}
                className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground focus-visible:outline-ring aria-pressed:text-foreground"
                onPointerEnter={() => setHighlight(provider)}
                onPointerLeave={() => setHighlight(null)}
                onFocus={() => setHighlight(provider)}
                onBlur={() => setHighlight(null)}
                onClick={() => filterProvider(provider)}
              >
                <span
                  className="size-2.5 rounded-xs"
                  style={{ backgroundColor: PROVIDER_PRESENTATION[provider].color }}
                />
                {PROVIDER_PRESENTATION[provider].label}
                <span aria-hidden className="font-medium text-foreground">
                  {format(merged.providers.find((p) => p.provider === provider)?.[field] ?? null)}
                </span>
              </button>
            ))}
            {overlay && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-dashed" />
                {gt`Previous period`}
              </span>
            )}
          </div>
        </div>
      </section>
      {comparingPeriods &&
        priced &&
        previous.totalTokens > 0 &&
        previous.costUsd > 0 &&
        merged.totalTokens > previous.totalTokens &&
        merged.costUsd < previous.costUsd && (
          <p className="text-xs text-muted-foreground">{gt`Token usage increased while estimated cost fell.`}</p>
        )}
      <div className="grid items-start gap-x-7 gap-y-4 border-t border-border pt-3 @5xl:grid-cols-[1.15fr_1fr]">
        <section className="@container/models min-w-0 space-y-2">
          <ModelDistribution
            models={ranked}
            selected={vendor}
            onSelect={(next) => {
              setVendor(next);
              setExpanded(false);
            }}
          />
          <table className="w-full table-fixed text-right text-xs wrap-anywhere @max-md/models:block @max-md/models:[&_tr]:grid @max-md/models:[&_tr]:grid-cols-4 @max-md/models:[&_tr]:items-center [&_th:not(:first-child)]:ps-1">
            <thead className="text-muted-foreground @max-md/models:block">
              <tr className="border-b border-border [&>th]:pb-1 [&>th]:font-normal">
                <th className="text-left @max-md/models:sr-only">{gt`Model`}</th>
                <th className="@md/models:w-1/6">{gt`Share`}</th>
                <th className="@md/models:w-1/7">{gt`Input`}</th>
                <th className="@md/models:w-1/7">{gt`Output`}</th>
                <th className="@md/models:w-1/6">{gt`Cost`}</th>
              </tr>
            </thead>
            <tbody className="@max-md/models:block">
              {(expanded ? models : models.slice(0, 8)).map((model) => {
                const key = `${model.provider}:${model.model}`;
                const provider = PROVIDER_PRESENTATION[model.provider];
                const modelInput = model.totalTokens - model.tokens.outputTokens;
                return (
                  <tr
                    key={key}
                    className="border-b border-border/50 hover:bg-muted/40 [&>td]:py-1.5"
                  >
                    <td className="col-span-4 text-left @max-md/models:pb-0">
                      <div className="flex items-center gap-1 @md/models:gap-2">
                        <SharedTooltipTrigger
                          label={provider.label}
                          render={
                            <button
                              type="button"
                              className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:text-(--usage-accent)"
                              aria-pressed={isolatedProvider}
                              aria-label={`${provider.label} · ${isolatedProvider ? gt`All providers` : gt`Filter by provider`}`}
                              onClick={() => filterProvider(model.provider)}
                            >
                              <ProviderInstanceIcon
                                driverKind={provider.driverKind}
                                displayName={provider.label}
                                iconClassName="size-4 shrink-0"
                              />
                            </button>
                          }
                        />
                        <SharedTooltipTrigger
                          label={<UsageTooltip title={model.model} value={provider.label} />}
                          render={
                            <button
                              type="button"
                              className="min-w-0 flex-1 cursor-pointer text-left font-medium hover:underline focus-visible:outline-ring @md/models:truncate"
                              onClick={() => onSelectModel(key)}
                            />
                          }
                        >
                          {model.model}
                        </SharedTooltipTrigger>
                      </div>
                    </td>
                    <td>
                      <SharedTooltipTrigger
                        label={
                          <UsageTooltip
                            title={gt`Total tokens`}
                            value={tooltipTokens(model.totalTokens)}
                            rows={[
                              [gt`Input`, tooltipTokens(modelInput)],
                              ...cacheRows(
                                modelInput,
                                model.tokens.cachedInputTokens,
                                model.tokens.cacheCreationTokens,
                              ),
                              [gt`Output`, tooltipTokens(model.tokens.outputTokens)],
                              ...reasoningRows(model.tokens.reasoningTokens),
                            ]}
                          />
                        }
                        render={
                          <span
                            tabIndex={0}
                            className="block cursor-help ps-1 focus-visible:outline-ring"
                          />
                        }
                      >
                        {formatPercent(model.tokenShare, 1, locale)}
                        <span
                          aria-hidden
                          className="mt-1 block h-1 overflow-hidden rounded-full bg-muted"
                        >
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${100 * model.tokenShare}%`,
                              backgroundColor: vendorColor(modelVendor(model.model)),
                            }}
                          />
                        </span>
                      </SharedTooltipTrigger>
                    </td>
                    <td>{tokens(model.totalTokens - model.tokens.outputTokens)}</td>
                    <td>{tokens(model.tokens.outputTokens)}</td>
                    <td>
                      {isModelCostUnknown(model) ? (
                        gt`Unpriced`
                      ) : (
                        <SharedTooltipTrigger
                          label={
                            <UsageTooltip
                              title={model.unpricedRecords > 0 ? gt`Unpriced` : gt`API estimate`}
                              value={formatPercent(
                                model.unpricedRecords > 0
                                  ? model.unpricedRecords / model.records
                                  : model.costShare,
                                1,
                                locale,
                              )}
                            />
                          }
                          render={<span tabIndex={0} />}
                        >
                          {usd(model.costUsd)}
                          {model.unpricedRecords > 0 ? "*" : ""}
                        </SharedTooltipTrigger>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {models.length === 0 && (
            <p className="text-center text-xs text-muted-foreground">{gt`No token usage in this period.`}</p>
          )}
          {models.length > 8 && (
            <InlineButton
              tone="muted"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? gt`Show less` : gt`Show more`}
            </InlineButton>
          )}
        </section>
        <div className="min-w-0 space-y-3">
          <AgentRanking usage={merged} isolated={isolatedProvider} onSelect={filterProvider} />
          <section className="@container/activity min-w-0 space-y-1.5">
            <div className="flex items-baseline justify-between border-b border-border pb-1 text-xs">
              <h3 className="font-medium">{gt`Activity`}</h3>
              <span className="text-muted-foreground">
                {active} / {points.length}
              </span>
            </div>
            {activity}
          </section>
        </div>
      </div>
      {merged.totalTokens > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            <T>Breakdown</T>
          </summary>
          <div className="mt-4 grid gap-6 @2xl:grid-cols-2">
            <UsageShareBar
              label={gt`Tokens by type`}
              unit="tokens"
              segments={tokenTypeSegments(merged)}
              format={tokens}
            />
            {unpriced < 1 && (
              <UsageShareBar
                label={gt`Cost by type`}
                unit="usd"
                segments={costTypeSegments(merged.categoryCost)}
                format={usd}
              />
            )}
            {merged.speedCost.fast + merged.speedCost.ultrafast > 0 && (
              <UsageShareBar
                label={gt`Cost by speed`}
                unit="usd"
                segments={speedCostSegments(merged.speedCost)}
                format={usd}
                aside={<SpeedPremium premiumUsd={merged.speedCost.premium} />}
              />
            )}
            {unpriced < 1 && (
              <p className="text-xs text-muted-foreground">
                {gt`Cache savings`} · {usd(merged.costQuality.cacheSavingsUsd)}
              </p>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
