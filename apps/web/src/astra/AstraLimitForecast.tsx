import { useGT, useLocale, useMessages } from "gt-react";
import type { LimitPoolMember } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { formatPercent } from "@t3tools/shared/usageFormat";
import { usePrimarySettings } from "../hooks/useSettings";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { UsageTooltip } from "../components/usage/UsageTooltip";
import {
  formatDateTimeTimestamp,
  formatUpcomingTimestamp,
  resolveHour12,
} from "../timestampFormat";
import { limitForecast } from "./limitForecast";

export function AstraLimitForecast({ member, now }: { member: LimitPoolMember; now: number }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { account, window } = member;
  const forecast = limitForecast(window, Date.parse(account.limits.checkedAt), now);
  if (
    !account.limits.unavailable &&
    window.usedPercent >= 100 &&
    window.resetsAt &&
    Date.parse(window.resetsAt) > now
  ) {
    return (
      <p className="mt-3 text-xs font-medium text-error-foreground">
        {gt`Exhausted`} ·{" "}
        {gt`Resets ${{ time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m) }}`}
      </p>
    );
  }
  if (account.limits.unavailable || !forecast) return null;
  const {
    start,
    duration,
    elapsed,
    used,
    projected,
    exhaustion,
    hourly,
    ideal,
    average,
    sustainable,
  } = forecast;
  const warning = exhaustion !== null;
  const reading =
    formatDateTimeTimestamp(account.limits.checkedAt, timestampFormat) +
    " · " +
    gt`${{ used: Math.round(window.usedPercent) }}% used`;
  const endX = warning ? 100 / projected : 100;
  const endY = 100 - Math.min(100, projected * 100);
  const caption = warning
    ? gt`Estimated depletion in ${{ duration: formatDuration(exhaustion - now, m) }}`
    : gt`At this pace, ${{ remaining: Math.round(100 * (1 - projected)) }}% left at reset`;
  const weekly = window.kind === "weekly" && window.windowDurationMins === 10080;
  const pace = hourly ? gt`Hourly pace` : gt`Daily pace`;
  const ticks = weekly ? 7 : 5;
  const format = new Intl.DateTimeFormat(
    locale,
    weekly
      ? { weekday: "short" }
      : hourly
        ? { hour: "numeric", minute: "2-digit", hour12: resolveHour12(timestampFormat) }
        : { month: "short", day: "numeric" },
  );
  return (
    <div className="mt-auto pt-3">
      <SharedTooltipTrigger
        label={reading}
        render={
          <div
            className="relative h-20 border-y border-border outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            role="img"
            tabIndex={0}
            aria-label={reading}
          />
        }
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {Array.from({ length: ticks }, (_, i) => {
            const x = (i * 100) / (weekly ? ticks : ticks - 1);
            return (
              <line
                key={i}
                x1={x}
                y1="0"
                x2={x}
                y2="100"
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
                className="text-border/70"
              />
            );
          })}
          {warning && (
            <rect
              x={endX}
              y="0"
              width={100 - endX}
              height="100"
              fill="currentColor"
              className="text-error/10"
            />
          )}
          <path
            d={`M0 100 L${elapsed * 100} ${100 - used * 100} V100 Z`}
            className="text-(--usage-accent)/10"
            fill="currentColor"
          />
          <line
            x1="0"
            y1="100"
            x2="100"
            y2="0"
            stroke="currentColor"
            strokeDasharray="6 4"
            strokeWidth="1.25"
            vectorEffect="non-scaling-stroke"
            className="text-muted-foreground"
          />
          <line
            x1="0"
            y1="100"
            x2={elapsed * 100}
            y2={100 - used * 100}
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            className="text-(--usage-accent)"
          />
          <line
            x1={elapsed * 100}
            y1={100 - used * 100}
            x2={endX}
            y2={endY}
            stroke="currentColor"
            strokeWidth="2"
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
            className={warning ? "text-error" : "text-(--usage-accent)"}
          />
        </svg>
        <span
          aria-hidden
          className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-(--usage-accent) ring-2 ring-card"
          style={{ left: `${elapsed * 100}%`, top: `${100 - used * 100}%` }}
        />
        {warning && (
          <span
            aria-hidden
            className="absolute top-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-error ring-2 ring-card"
            style={{ left: `${endX}%` }}
          />
        )}
      </SharedTooltipTrigger>
      <div className="mt-1 flex justify-between text-2xs text-muted-foreground" aria-hidden>
        {Array.from({ length: ticks }, (_, i) => (
          <span key={i} className={weekly ? "flex-1 text-center" : undefined}>
            {format.format(start + duration * (weekly ? (i + 0.5) / ticks : i / (ticks - 1)))}
          </span>
        ))}
      </div>
      <div
        role="group"
        aria-label={pace}
        className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-2xs text-muted-foreground"
      >
        {[
          {
            label: gt`Average`,
            value: average,
            line: "border-t-2 border-(--usage-accent)",
            hint: gt`Average usage from the start of the period to the last reading.`,
          },
          {
            label: gt`Ideal`,
            hint: gt`Pace that spreads the full quota evenly across the period.`,
            value: ideal,
            line: "border-t border-dashed border-muted-foreground",
          },
          {
            label: gt`Sustainable`,
            value: sustainable,
            hint: gt`Maximum average pace from the last reading until reset without running out early.`,
          },
        ].map(({ label, value, line, hint }) => (
          <SharedTooltipTrigger
            key={label}
            label={
              <UsageTooltip title={pace} value={formatPercent(value, 1, locale)}>
                {hint}
              </UsageTooltip>
            }
            render={
              <span
                tabIndex={0}
                className="inline-flex cursor-help items-center gap-1 py-1 outline-ring hover:text-foreground focus-visible:text-foreground"
              />
            }
          >
            {line && <span aria-hidden className={`w-3 ${line}`} />}
            {label}
          </SharedTooltipTrigger>
        ))}
      </div>
      <p className="mt-2 border-t border-border pt-3 text-xs text-foreground">
        <span
          className={
            warning ? "font-semibold text-error-foreground" : "font-semibold text-(--usage-accent)"
          }
        >
          {warning ? gt`At risk` : gt`On track`}
        </span>
        {" · "}
        {caption}
      </p>
      {warning && (
        <p className="mt-1 text-xs text-muted-foreground">{gt`Resets ${{ time: formatUpcomingTimestamp(new Date(start + duration).toISOString(), timestampFormat, now, undefined, m) }}`}</p>
      )}
    </div>
  );
}
