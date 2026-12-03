import { azureDevOps } from "./azureDevOps.js";
import type { Adapter } from "./types.js";

export type { Adapter } from "./types.js";

export const adapters: Record<string, Adapter> = {
  [azureDevOps.id]: azureDevOps,
};

export const adapterIds = Object.keys(adapters);
