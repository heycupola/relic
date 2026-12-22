"use client";

import { cn } from "@repo/ui/lib/utils";
import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  "value" | "onChange" | "children"
> {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
}

export function Select({ value, onChange, options, className, onKeyDown, ...props }: SelectProps) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <select
        {...props}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Escape belongs to the open picker, not to a surrounding dialog.
          if (e.key === "Escape") e.preventDefault();
          onKeyDown?.(e);
        }}
        className="min-h-11 w-full cursor-pointer appearance-none truncate rounded-[0.625rem] border border-input bg-card px-3 py-2 pe-9 text-sm text-foreground transition-colors hover:border-foreground/40 focus:border-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
    </div>
  );
}
