import type { UsageProviderKind } from "@t3tools/contracts";
import { formatCount, formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { useGT, useLocale } from "gt-react";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { UsageTooltip, tooltipTokens } from "../components/usage/UsageTooltip";
import { PROVIDER_PRESENTATION } from "../components/usage/usageProviders";

export function AgentRanking({
  usage,
  isolated,
  onSelect,
}: {
  usage: MergedUsage;
  isolated: boolean;
  onSelect: (provider: UsageProviderKind) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const agents = usage.providers.toSorted((a, b) => b.totalTokens - a.totalTokens);
  if (!agents.length) return null;
  const totals = new Map<UsageProviderKind, { output: number; unpriced: number }>();
  for (const model of usage.models) {
    const row = totals.get(model.provider) ?? { output: 0, unpriced: 0 };
    row.output += model.tokens.outputTokens;
    row.unpriced += model.unpricedRecords;
    totals.set(model.provider, row);
  }
  const columns =
    "grid grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_1.2fr] items-center gap-x-1 text-right @md/agents:grid-cols-[minmax(0,2.6fr)_1fr_1fr_1fr_1.2fr]";
  return (
    <section aria-label={gt`Agents`} className="@container/agents min-w-0 space-y-2 text-xs">
      <h3 className="font-medium">{gt`Agents`}</h3>
      <div>
        <div aria-hidden className={`${columns} border-b border-border pb-1 text-muted-foreground`}>
          <span />
          <span>{gt`Sessions`}</span>
          <span>{gt`Input`}</span>
          <span>{gt`Output`}</span>
          <span>{gt`Cost`}</span>
        </div>
        {agents.map((agent) => {
          const { label, driverKind } = PROVIDER_PRESENTATION[agent.provider];
          const { output, unpriced } = totals.get(agent.provider) ?? { output: 0, unpriced: 0 };
          const input = agent.totalTokens - output;
          const cost =
            agent.records > 0 && unpriced === agent.records
              ? gt`Unpriced`
              : `${formatUsd(agent.costUsd, locale)}${unpriced ? "*" : ""}`;
          const share = formatPercent(agent.tokenShare, 1, locale);
          return (
            <SharedTooltipTrigger
              key={agent.provider}
              label={
                <UsageTooltip
                  title={label}
                  value={tooltipTokens(agent.totalTokens)}
                  rows={[
                    [gt`Share`, share],
                    [gt`Input`, tooltipTokens(input)],
                    [gt`Output`, tooltipTokens(output)],
                  ]}
                >
                  {unpriced > 0 && (
                    <div>
                      {gt`Unpriced`} · {formatPercent(unpriced / agent.records, 1, locale)}
                    </div>
                  )}
                  <div>{isolated ? gt`All providers` : gt`Filter by provider`}</div>
                </UsageTooltip>
              }
              render={
                <button
                  type="button"
                  aria-pressed={isolated}
                  onClick={() => onSelect(agent.provider)}
                  className={`${columns} w-full cursor-pointer border-b border-border/50 py-1.5 wrap-anywhere hover:bg-muted/40 focus-visible:outline-ring aria-pressed:text-(--usage-accent)`}
                />
              }
            >
              <span className="min-w-0 space-y-1.5 pe-2 text-left">
                <span className="flex items-center gap-1.5 font-medium">
                  <ProviderInstanceIcon
                    driverKind={driverKind}
                    displayName={label}
                    iconClassName="size-4 shrink-0"
                  />
                  <span>{label}</span>
                </span>
                <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-current opacity-70"
                    style={{ width: `${agent.tokenShare * 100}%` }}
                  />
                </span>
              </span>
              <span>
                <span className="sr-only">{gt`Sessions`} </span>
                {formatCount(agent.sessions, locale)}
              </span>
              <span>
                <span className="sr-only">{gt`Input`} </span>
                {formatTokens(input, locale)}
              </span>
              <span>
                <span className="sr-only">{gt`Output`} </span>
                {formatTokens(output, locale)}
              </span>
              <span>
                <span className="sr-only">{gt`Cost`} </span>
                {cost}
              </span>
            </SharedTooltipTrigger>
          );
        })}
      </div>
    </section>
  );
}
