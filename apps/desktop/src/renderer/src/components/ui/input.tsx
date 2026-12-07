import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";
import { cn } from "./cn.ts";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-8 w-full rounded-md border border-border bg-bg px-2.5 text-xs text-fg placeholder:text-fg-subtle focus:border-border-strong focus:outline-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "h-8 rounded-md border border-border bg-bg px-2 text-xs text-fg focus:border-border-strong focus:outline-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}
