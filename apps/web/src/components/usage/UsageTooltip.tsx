import { Children, type ReactNode } from "react";

export const tooltipTokens = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
}).format;

export function UsageTooltip({
  title,
  value,
  rows,
  children,
}: {
  title: string;
  value?: ReactNode;
  rows?: readonly (readonly [string, ReactNode, "secondary"?])[];
  children?: ReactNode;
}) {
  return (
    <div className="min-w-[min(12rem,70vw)] space-y-1.5 px-1 py-1 text-start tabular-nums">
      <div className="flex items-baseline justify-between gap-4 font-medium">
        <span className="min-w-0 wrap-anywhere">{title}</span>
        {value != null && <span className="shrink-0">{value}</span>}
      </div>
      {rows?.map(([label, amount, level]) => (
        <div
          key={label}
          className={`flex items-baseline justify-between gap-4 ${level === "secondary" ? "ps-3 opacity-85" : ""}`}
        >
          <span className="text-muted-foreground">{label}</span>
          <span className="text-end">{amount}</span>
        </div>
      ))}
      {Children.toArray(children).length > 0 && (
        <div className="space-y-1 border-t border-border pt-1.5 text-muted-foreground">
          {children}
        </div>
      )}
    </div>
  );
}
