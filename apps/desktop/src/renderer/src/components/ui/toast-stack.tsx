import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "./cn.ts";

export interface ToastItem {
  readonly id: string;
  readonly tone: "ok" | "error" | "warn";
  readonly message: string;
}

export function cleanIpcErrorMessage(raw: string): string {
  return raw
    .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  readonly toasts: readonly ToastItem[];
  readonly onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Notifications"
      className="pointer-events-none fixed top-14 right-3 z-[60] flex w-[min(26rem,calc(100vw-1.5rem))] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[13px] leading-snug shadow-lg",
            toast.tone === "error"
              ? "border-danger-border bg-danger-surface text-danger-fg"
              : toast.tone === "warn"
                ? "border-warn-border bg-warn-surface text-warn-fg"
                : "border-ok-border bg-ok-surface text-ok-fg",
          )}
        >
          {toast.tone === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          ) : toast.tone === "warn" ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
          )}
          <span className="min-w-0 flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(toast.id)}
            className="mt-0.5 shrink-0 cursor-pointer rounded p-0.5 opacity-70 hover:bg-black/20 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
