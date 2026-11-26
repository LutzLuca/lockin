import type {
  AttemptRecord,
  AttemptStatus,
  ChallengeWithAttempts,
  CreateChallengeInput,
  FilePickerKind,
  LiveGameState,
  LiveSessionStatus,
  RomIdentity,
  ToolSettings,
  ToolStatus,
} from "@lockin/domain";

export interface LockinDesktopApi {
  readonly platform: string;
  readonly pickFile: (kind: FilePickerKind) => Promise<string | null>;
  readonly getSettings: () => Promise<ToolSettings>;
  readonly saveSettings: (settings: ToolSettings) => Promise<ToolSettings>;
  readonly checkToolStatus: () => Promise<ToolStatus>;
  readonly inspectRom: (filePath: string) => Promise<RomIdentity>;
  readonly listChallenges: () => Promise<readonly ChallengeWithAttempts[]>;
  readonly createChallenge: (
    input: CreateChallengeInput,
  ) => Promise<{ readonly challenge: ChallengeWithAttempts; readonly attempt: AttemptRecord }>;
  readonly createAttempt: (challengeId: string, randomize: boolean) => Promise<AttemptRecord>;
  readonly setAttemptStatus: (attemptId: string, status: AttemptStatus) => Promise<void>;
  readonly launchAttempt: (attemptId: string) => Promise<LiveSessionStatus>;
  readonly saveCheckpoint: () => Promise<string>;
  readonly closeSession: (saveBeforeClose: boolean) => Promise<void>;
  readonly getSessionStatus: () => Promise<LiveSessionStatus>;
  readonly onSessionStatus: (listener: (status: LiveSessionStatus) => void) => () => void;
  readonly getLiveGameState: () => Promise<LiveGameState | null>;
  readonly onLiveGameState: (listener: (state: LiveGameState | null) => void) => () => void;
  readonly hasDebugTrace: () => Promise<boolean>;
  readonly exportDebugTrace: () => Promise<string | null>;
}

declare global {
  interface Window {
    readonly lockin?: LockinDesktopApi;
  }
}
