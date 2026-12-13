import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn.ts";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-strong disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-fg hover:bg-primary/90",
        secondary: "bg-surface-2 text-fg border border-border hover:bg-surface-3",
        outline:
          "border border-border bg-transparent text-fg-muted hover:bg-surface-2 hover:text-fg",
        ghost: "text-fg-muted hover:bg-surface-2 hover:text-fg",
        destructive:
          "border border-danger-border bg-danger-surface text-danger-fg hover:bg-danger/25",
        ok: "border border-ok-border bg-ok-surface text-ok-fg hover:bg-ok/25",
        warn: "border border-warn-border bg-warn-surface text-warn-fg hover:bg-warn/25",
      },
      size: {
        xs: "h-6 px-2 text-[11px]",
        sm: "h-8 px-3 text-[13px]",
        default: "h-9 px-3.5 text-sm",
        icon: "h-8 w-8",
        "icon-xs": "h-6 w-6",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  );
}
