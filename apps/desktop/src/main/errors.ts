import type { SessionCapabilities } from "@lockin/domain";
import { Data } from "effect";

export class ServiceDisposedError extends Data.TaggedError("ServiceDisposedError")<{
  readonly message: string;
}> {
  constructor(message = "Lockin is shutting down.") {
    super({ message });
  }
}

export class SessionNotConnectedError extends Data.TaggedError("SessionNotConnectedError")<{
  readonly message: string;
}> {
  constructor(message = "BizHawk session is not connected.") {
    super({ message });
  }
}

export class SessionAlreadyRunningError extends Data.TaggedError("SessionAlreadyRunningError")<{
  readonly message: string;
}> {
  constructor(
    message = "An emulator session is already running. Close it before launching another.",
  ) {
    super({ message });
  }
}

export class CapabilityUnsupportedError extends Data.TaggedError("CapabilityUnsupportedError")<{
  readonly capability: keyof SessionCapabilities;
  readonly message: string;
}> {}

export type LockinEntityKind =
  | "challenge"
  | "attempt"
  | "checkpoint"
  | "preset"
  | "room"
  | "rom"
  | "trace";

export class EntityNotFoundError extends Data.TaggedError("EntityNotFoundError")<{
  readonly entity: LockinEntityKind;
  readonly id?: string;
  readonly message: string;
}> {}

export class InvalidOperationError extends Data.TaggedError("InvalidOperationError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class RomLibraryError extends Data.TaggedError("RomLibraryError")<{
  readonly code: "not_found" | "unsupported_rom" | "io_failed";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class CheckpointError extends Data.TaggedError("CheckpointError")<{
  readonly code:
    | "missing_file"
    | "restore_failed"
    | "wipe_confirmation_required"
    | "busy"
    | "save_failed"
    | "not_supported";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PokemonEditError extends Data.TaggedError("PokemonEditError")<{
  readonly code:
    | "out_of_range"
    | "no_empty_slot"
    | "nothing_to_undo"
    | "invalid_input"
    | "persistence_failed";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class IpcAuthorizationError extends Data.TaggedError("IpcAuthorizationError")<{
  readonly message: string;
}> {}

export class BizHawkError extends Data.TaggedError("BizHawkError")<{
  readonly code?:
    | "exe_not_found"
    | "process_error"
    | "exited"
    | "timeout"
    | "bridge_error"
    | "preferences_sync_failed"
    | "config_io_failed";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export function formatUnknownError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
