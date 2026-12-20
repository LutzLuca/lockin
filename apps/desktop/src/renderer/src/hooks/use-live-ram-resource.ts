import { useCallback, useEffect, useState } from "react";

export interface RamEditorStatusMessage {
  readonly tone: "ok" | "err";
  readonly text: string;
}

export interface LiveRamResourceState {
  readonly supported: boolean;
  readonly canEdit: boolean;
  readonly disabledReason: string | null;
}

export function useLiveRamResource<T extends LiveRamResourceState>({
  scene,
  disabled,
  battleReason,
  onLoad,
  onLoaded,
}: {
  readonly scene: string | null;
  readonly disabled: boolean;
  readonly battleReason: string;
  readonly onLoad: () => Promise<T>;
  readonly onLoaded?: (next: T) => void;
}) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<RamEditorStatusMessage | null>(null);

  const applyLoaded = useCallback(
    (next: T) => {
      setData(next);
      onLoaded?.(next);
    },
    [onLoaded],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      applyLoaded(await onLoad());
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, [applyLoaded, onLoad]);

  useEffect(() => {
    if (scene === "battle") return undefined;
    let cancelled = false;
    void onLoad()
      .then((next) => {
        if (!cancelled) applyLoaded(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStatusMessage({
            tone: "err",
            text: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [applyLoaded, onLoad, scene]);

  const inBattle = scene === "battle";
  const waitingForMenuClose = Boolean(data?.supported && !data.canEdit && scene === "overworld");

  useEffect(() => {
    if (!waitingForMenuClose || disabled || saving) return undefined;
    let cancelled = false;
    const timer = setInterval(() => {
      void onLoad()
        .then((next) => {
          if (!cancelled) applyLoaded(next);
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [applyLoaded, disabled, onLoad, saving, waitingForMenuClose]);

  const runMutation = useCallback(
    async <R>(
      action: () => Promise<R>,
      onSuccess: (result: R) => { readonly next: T; readonly message: string },
      onError?: () => void,
    ) => {
      setSaving(true);
      setStatusMessage(null);
      try {
        const result = await action();
        const { next, message } = onSuccess(result);
        applyLoaded(next);
        setStatusMessage({ tone: "ok", text: message });
      } catch (err) {
        setStatusMessage({
          tone: "err",
          text: err instanceof Error ? err.message : String(err),
        });
        onError?.();
      } finally {
        setSaving(false);
      }
    },
    [applyLoaded],
  );

  const effectiveCanEdit = Boolean(data?.supported && data.canEdit && !inBattle);
  const effectiveDisabledReason = inBattle ? battleReason : (data?.disabledReason ?? null);
  const canWrite = effectiveCanEdit && !disabled && !saving && !loading;

  return {
    data,
    loading,
    saving,
    statusMessage,
    setStatusMessage,
    effectiveCanEdit,
    effectiveDisabledReason,
    canWrite,
    refresh,
    runMutation,
  };
}
