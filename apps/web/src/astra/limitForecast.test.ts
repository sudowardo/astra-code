import { expect, it } from "vite-plus/test";
import { limitForecast } from "./limitForecast";

const start = Date.parse("2026-12-01T00:00:00Z");
const hour = 3_600_000;
const session = {
  id: "session",
  kind: "session",
  label: "Session",
  windowDurationMins: 300,
  usedPercent: 40,
  resetsAt: new Date(start + 5 * hour).toISOString(),
} as const;

it("anchors exhaustion to the provider reading even when the page opens later", () => {
  const checkedAt = start + hour;
  expect(limitForecast(session, checkedAt, start + 2 * hour)?.exhaustion).toBe(start + 2.5 * hour);
  expect(limitForecast(session, checkedAt, start + 3 * hour)).toBeNull();
});

it("distinguishes the full allowance from the sustainable rate after a burst", () => {
  const reading = start + 2 * hour;
  const forecast = limitForecast({ ...session, usedPercent: 60 }, reading, reading);
  expect(forecast?.average).toBeCloseTo(0.3);
  expect(forecast?.ideal).toBeCloseTo(0.2);
  expect(forecast?.sustainable).toBeCloseTo(0.4 / 3);
  expect(forecast?.exhaustion).toBeCloseTo(start + 200 * 60_000);
});

it("distinguishes spending exactly the allowance from running out early", () => {
  const now = start + 2 * hour;
  expect(limitForecast(session, now, now)).toMatchObject({ projected: 1, exhaustion: null });
  expect(limitForecast({ ...session, usedPercent: 10 }, now, now)).toMatchObject({
    projected: 0.25,
    exhaustion: null,
  });
});

it("does not project a missing, expired or not yet started usage window", () => {
  const now = start + hour;
  expect(limitForecast({ ...session, windowDurationMins: undefined }, now, now)).toBeNull();
  expect(limitForecast({ ...session, resetsAt: undefined }, now, now)).toBeNull();
  expect(limitForecast(session, start, now)).toBeNull();
  expect(limitForecast(session, now, start + 5 * hour)).toBeNull();
});
