export interface LockinDesktopApi {
  readonly platform: string;
}

declare global {
  interface Window {
    readonly lockin?: LockinDesktopApi;
  }
}
