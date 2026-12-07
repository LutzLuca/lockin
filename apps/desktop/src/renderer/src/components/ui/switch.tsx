import { Switch as SwitchPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "./cn.ts";

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-border-strong bg-surface-3 p-0.5 transition-colors focus-visible:ring-1 focus-visible:ring-fg-muted focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 data-[state=checked]:border-ok-border data-[state=checked]:bg-ok",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full bg-fg shadow-xs transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-bg data-[state=unchecked]:translate-x-0",
        )}
      />
    </SwitchPrimitive.Root>
  );
}
