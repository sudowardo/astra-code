import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPool,
  type LimitPresentations,
  providersWithLimits,
} from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { providerClients } from "../components/settings/providerDriverMeta";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTrigger,
} from "../components/ui/popover";
import { useNowMinute } from "../hooks/useNowMinute";
import { environmentPresentations } from "../state/presentation";

const LimitCards = lazy(async () => ({
  default: (await import("../components/usage/UsageLimitsPooled")).UsageLimitsPooled,
}));

type Driver = LimitPool["driver"];

function forDriver(presentations: LimitPresentations, driver: Driver): LimitPresentations {
  return new Map(
    Array.from(presentations, ([id, { entry, serverConfig }]) => [
      id,
      {
        entry,
        serverConfig: serverConfig && {
          providers: serverConfig.providers.filter((provider) => provider.driver === driver),
          usageLimitSources: serverConfig.usageLimitSources?.flatMap((source) => {
            const accounts = source.accounts.filter((account) => account.driver === driver);
            return accounts.length ? [{ ...source, accounts }] : [];
          }),
        },
      },
    ]),
  );
}

function driverLabel(driver: Driver) {
  return providerClients.get(driver)?.label ?? String(driver);
}

export function AstraSidebarLimits() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [handle] = useState(() => PopoverCreateHandle<Driver>());
  const gt = useGT();
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const drivers = new Set(pools.map((pool) => pool.driver));
  for (const { serverConfig } of presentations.values()) {
    for (const provider of providersWithLimits(serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      if (
        limits?.externalUsage ||
        limits?.needsUsageAccess ||
        limits?.unavailable?.reason === "probeFailed"
      ) {
        drivers.add(provider.driver);
      }
    }
  }
  if (!drivers.size) return null;
  return (
    <div
      role="group"
      aria-label={gt`Usage limits`}
      className="flex min-w-0 items-center gap-1.5 overflow-x-auto border-y border-sidebar-border py-1.5 [scrollbar-width:none] [--usage-accent:var(--color-teal-700)] dark:[--usage-accent:var(--color-teal-300)]"
    >
      {Array.from(drivers, (driver) => {
        const pool = pools.find((candidate) => candidate.driver === driver);
        const windows = pool ? displayLimitWindows(pool) : [];
        const remaining = windows.length
          ? Math.min(...windows.map((window) => window.remainingPercent))
          : null;
        const label = driverLabel(driver);
        const status = remaining === null ? gt`Unavailable` : gt`${{ remaining }}% left`;
        const color =
          remaining === null
            ? "var(--muted-foreground)"
            : remaining <= 10
              ? "var(--error)"
              : remaining <= 20
                ? "var(--warning)"
                : "var(--usage-accent)";
        return (
          <PopoverTrigger
            key={driver}
            handle={handle}
            payload={driver}
            openOnHover
            delay={150}
            closeDelay={150}
            render={
              <button
                type="button"
                aria-label={`${label} · ${status}`}
                className="relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-foreground/10"
              />
            }
          >
            <ProviderInstanceIcon
              driverKind={driver}
              displayName={label}
              iconClassName="size-4.5"
            />
            <span
              aria-hidden
              className="absolute end-0.5 top-0.5 z-40 size-3 rounded-full bg-sidebar ring-1 ring-sidebar"
              style={{
                background: remaining
                  ? `conic-gradient(${color} ${remaining}%,color-mix(in srgb, ${color} 25%, var(--sidebar)) 0)`
                  : color,
              }}
            >
              {remaining !== 0 && <span className="absolute inset-0.5 rounded-full bg-sidebar" />}
            </span>
          </PopoverTrigger>
        );
      })}
      <Popover handle={handle}>
        {({ payload }) =>
          payload ? (
            <PopoverPopup
              side="top"
              align="start"
              width="md"
              padding="none"
              aria-label={driverLabel(payload)}
            >
              <Suspense
                fallback={<p className="p-3 text-xs text-muted-foreground">{gt`Loading`}</p>}
              >
                <LimitCards presentations={forDriver(presentations, payload)} now={now} />
              </Suspense>
            </PopoverPopup>
          ) : null
        }
      </Popover>
    </div>
  );
}
