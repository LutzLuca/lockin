import { contextBridge } from "electron";
import type { LockinDesktopApi } from "./api.ts";

const api: LockinDesktopApi = {
  platform: process.platform,
};

contextBridge.exposeInMainWorld("lockin", api);
