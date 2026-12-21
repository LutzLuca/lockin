import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "../../components/ui/cn.ts";

export function RoomCodeCopyButton({
  roomCode,
  size = "sm",
}: {
  readonly roomCode: string;
  readonly size?: "sm" | "md";
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(roomCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Copy room invite code"
      className={cn(
        "inline-flex cursor-pointer items-center rounded bg-surface-2 font-mono text-xs hover:bg-surface-3",
        size === "md"
          ? "gap-1.5 px-2.5 py-1 text-fg"
          : "gap-1 px-2 py-0.5 text-fg-muted hover:text-fg",
      )}
    >
      <span>{roomCode}</span>
      {copied ? (
        <Check className={size === "md" ? "h-3.5 w-3.5 text-ok" : "h-3 w-3 text-ok"} />
      ) : (
        <Copy className={size === "md" ? "h-3.5 w-3.5 text-fg-muted" : "h-3 w-3"} />
      )}
    </button>
  );
}
