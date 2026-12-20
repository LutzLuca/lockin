import type { IpcEventContract, IpcInvokeContract } from "./ipc-contract.ts";

export type LockinDesktopApi = {
  readonly platform: string;
} & {
  readonly [K in keyof IpcInvokeContract]: IpcInvokeContract[K]["input"] extends undefined
    ? () => Promise<IpcInvokeContract[K]["output"]>
    : (input: IpcInvokeContract[K]["input"]) => Promise<IpcInvokeContract[K]["output"]>;
} & {
  readonly [K in keyof IpcEventContract as `on${Capitalize<K>}`]: (
    listener: (payload: IpcEventContract[K]) => void,
  ) => () => void;
};

declare global {
  interface Window {
    readonly lockin?: LockinDesktopApi;
  }
}
