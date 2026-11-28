import { useId, type ReactNode } from "react";

import { cn } from "cn";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** A single-choice row of small buttons (e.g. 10 / 15 / 20 / 30 min). */
export function OptionGroup<T extends string | number>({
  label,
  options,
  value,
  onChange,
  format = String,
  className,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  format?: (option: T) => string;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      variant="outline"
      size="sm"
      spacing={0}
      value={[String(value)]}
      onValueChange={(pressed) => {
        // Pressing the selected option again would leave nothing selected;
        // keep the current choice instead.
        const next = options.find((option) => String(option) === pressed[0]);
        if (next !== undefined && next !== value) {
          onChange(next);
        }
      }}
      className={cn("w-full", className)}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={String(option)}
          value={String(option)}
          className="flex-1 data-pressed:bg-primary data-pressed:text-primary-foreground data-pressed:hover:bg-primary/90"
        >
          {format(option)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A labelled switch with an optional explanation underneath. */
export function SwitchRow({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id}>{label}</Label>
        {description ? (
          <p className="text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <Switch
        id={id}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next)}
        className="mt-0.5"
      />
    </div>
  );
}

/** A titled group of controls inside the settings card. */
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm leading-none font-medium">{label}</span>
      {children}
    </div>
  );
}
