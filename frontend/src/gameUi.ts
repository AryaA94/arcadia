import type { ComponentType } from "react";
import type { VerifiedGameProps } from "@hub/types";

/**
 * Finds the UI of every verified game: games/<key>/ui/index.tsx. This is the only place the hub
 * looks inside the games folder, and it looks by pattern, so a new game needs no change here.
 */
const modules = import.meta.glob<{ default: ComponentType<VerifiedGameProps> }>("../../games/*/ui/index.tsx");

const byKey: Record<string, () => Promise<{ default: ComponentType<VerifiedGameProps> }>> = {};
for (const [path, load] of Object.entries(modules)) {
  const key = /games\/([^/]+)\/ui\//.exec(path)?.[1];
  if (key) byKey[key] = load;
}

export const verifiedGameKeys = () => Object.keys(byKey).sort();
export const hasGameUi = (key: string) => key in byKey;
export async function loadGameUi(key: string): Promise<ComponentType<VerifiedGameProps> | null> {
  return byKey[key] ? (await byKey[key]()).default : null;
}
