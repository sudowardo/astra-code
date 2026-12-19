import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { elapsedShare } from "@t3tools/shared/usageLimits";

export function limitForecast(window: ServerProviderUsageWindow, checkedAt: number, now: number) {
  const end = window.resetsAt && Date.parse(window.resetsAt);
  if (!end || !window.windowDurationMins || end <= now || !Number.isFinite(checkedAt)) return null;

  // The counter belongs to the last provider reading. Opening the page later must not slow the forecast.
  const elapsed = elapsedShare(window, checkedAt);
  if (elapsed === null || elapsed <= 0 || elapsed >= 1 || window.usedPercent >= 100) return null;
  const duration = window.windowDurationMins * 60_000;
  const start = end - duration;
  const used = window.usedPercent / 100;
  const projected = used / elapsed;
  const exhaustion = projected > 1 ? start + duration / projected : null;
  if (exhaustion !== null && exhaustion <= now) return null;
  const hourly = duration <= 86_400_000;
  const ideal = (hourly ? 3_600_000 : 86_400_000) / duration;
  const average = projected * ideal;
  const sustainable = ((1 - used) / (1 - elapsed)) * ideal;
  return {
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
  };
}
