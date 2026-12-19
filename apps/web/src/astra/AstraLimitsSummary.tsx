import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { providerClients } from "../components/settings/providerDriverMeta";
import { InlineButton } from "../components/ui/button";
import { useNowMinute } from "../hooks/useNowMinute";
import { limitForecast } from "./limitForecast";

export function AstraLimitsSummary({
  presentations,
  onOpen,
}: {
  presentations: LimitPresentations;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const statuses = pools
    .map((pool) => {
      const windows = displayLimitWindows(pool);
      const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
      const remaining = Math.min(...windows.map((window) => window.remainingPercent));
      const forecasts = windows.map((window) => {
        const member = window.columns.length === 1 ? window.members[0] : undefined;
        if (!member || member.account.limits.unavailable) return null;
        return limitForecast(member.window, Date.parse(member.account.limits.checkedAt), now);
      });
      const exhaustion = Math.min(...forecasts.map((f) => f?.exhaustion ?? Infinity));
      const exhausted = windows.some(
        (window) =>
          window.remainingPercent === 0 &&
          window.members.length > 0 &&
          window.members.every(
            (member) =>
              !member.account.limits.unavailable &&
              member.window.usedPercent >= 100 &&
              member.window.resetsAt &&
              Date.parse(member.window.resetsAt) > now,
          ),
      );
      return {
        label,
        remaining,
        exhausted,
        exhaustion,
        onTrack: forecasts.length > 0 && forecasts.every(Boolean),
      };
    })
    .sort((a, b) => Number(b.exhausted) - Number(a.exhausted) || a.exhaustion - b.exhaustion);
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
      <InlineButton onClick={onOpen}>{gt`Limits now`}</InlineButton>
      {statuses.map(({ label, remaining, exhaustion, exhausted, onTrack }, index) => (
        <span
          key={label}
          className={
            exhausted
              ? "text-error-foreground"
              : Number.isFinite(exhaustion)
                ? "text-warning-foreground"
                : undefined
          }
        >
          <span
            aria-hidden
            className="me-1.5 inline-block size-1.5 rounded-full bg-current align-middle"
          />
          {label} ·{" "}
          {exhausted
            ? gt`Exhausted`
            : Number.isFinite(exhaustion)
              ? gt`At risk`
              : onTrack
                ? gt`On track`
                : Number.isFinite(remaining)
                  ? gt`${{ remaining }}% left`
                  : gt`Unavailable`}
          {index === 0 && !exhausted && Number.isFinite(exhaustion) && (
            <>
              {" "}
              · {gt`Estimated depletion in ${{ duration: formatDuration(exhaustion - now, m) }}`}
            </>
          )}
        </span>
      ))}
    </section>
  );
}
