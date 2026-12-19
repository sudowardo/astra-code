import { BoxesIcon } from "lucide-react";
import { useGT, useLocale } from "gt-react";
import { formatCount, formatPercent } from "@t3tools/shared/usageFormat";
import type { ModelTotals } from "@t3tools/shared/usageMerge";
import { AnthropicIcon, GoogleIcon, OpenAI } from "../components/Icons";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { UsageTooltip, tooltipTokens } from "../components/usage/UsageTooltip";

const vendors = {
  openai: { label: "OpenAI", icon: OpenAI, color: "var(--contrast-foreground)" },
  anthropic: { label: "Anthropic", icon: AnthropicIcon, color: "#d97757" },
  google: { icon: GoogleIcon, color: "#4285f4" },
  other: { icon: BoxesIcon, color: "var(--muted-foreground)" },
};

export type ModelVendor = keyof typeof vendors;

export function modelVendor(model: string): ModelVendor {
  // A router or agent can serve several vendors. Only classify recognizable model IDs.
  const id = model.trim().toLowerCase().split("/").at(-1) ?? "";
  if (/^(?:openai[.:])?(?:gpt(?:[-._: ]|$)|o[134](?:[-.:]|$)|codex(?:[-.:]|$))/.test(id))
    return "openai";
  if (
    /^(?:(?:us|eu|apac|global)\.)?(?:anthropic[.:])?(?:claude|opus|sonnet|haiku|fable)(?:[-._: ]|$)/.test(
      id,
    )
  )
    return "anthropic";
  if (/^(?:google[.:])?(?:gemini|gemma)(?:[-._: ]|$)/.test(id)) return "google";
  return "other";
}

export function vendorColor(vendor: ModelVendor) {
  return vendors[vendor].color;
}

export function ModelVendorIcon({ model }: { model: string }) {
  const { icon: Icon, color } = vendors[modelVendor(model)];
  return <Icon aria-hidden className="size-3.5 shrink-0" style={{ color }} />;
}

export function ModelDistribution({
  models,
  selected,
  onSelect,
}: {
  models: readonly ModelTotals[];
  selected: ModelVendor | null;
  onSelect: (vendor: ModelVendor | null) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const totals = new Map<ModelVendor, number>();
  let total = 0;
  for (const model of models) {
    const vendor = modelVendor(model.model);
    totals.set(vendor, (totals.get(vendor) ?? 0) + model.totalTokens);
    total += model.totalTokens;
  }
  const segments = [...totals]
    .sort((a, b) => b[1] - a[1])
    .map(([vendor, amount]) => ({
      vendor,
      ...vendors[vendor],
      amount,
      label:
        vendor === "other" ? gt`Others` : vendor === "google" ? gt`Google` : vendors[vendor].label,
      share: formatPercent(total ? amount / total : 0, 1, locale),
    }));
  if (!total) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between text-xs">
        <h3 className="font-medium">{gt`Models`}</h3>
        <span className="text-muted-foreground">
          {gt`Total tokens`} · {formatCount(total, locale)}
        </span>
      </div>
      <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">
        {segments.map(
          ({ vendor, amount, color, label }) =>
            amount > 0 && (
              <SharedTooltipTrigger
                key={vendor}
                label={
                  <UsageTooltip
                    title={label}
                    value={tooltipTokens(amount)}
                    rows={[[gt`Share`, formatPercent(amount / total, 1, locale)]]}
                  />
                }
                render={
                  <span
                    className={`min-w-px ${selected && selected !== vendor ? "opacity-30" : ""}`}
                    style={{ flexGrow: amount, backgroundColor: color }}
                  />
                }
              />
            ),
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {segments.map(({ vendor, label, share, icon: Icon, color }) => (
          <button
            key={vendor}
            type="button"
            aria-pressed={selected === vendor}
            className="flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:text-foreground aria-pressed:underline aria-pressed:underline-offset-4"
            onClick={() => onSelect(selected === vendor ? null : vendor)}
          >
            <Icon aria-hidden className="size-3.5" style={{ color }} />
            {label} <span className="font-medium text-foreground">{share}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
