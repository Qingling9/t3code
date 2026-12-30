import { randomUUID } from "../lib/utils";
import {
  reconcileFavorites,
  sameFrame,
  type FavoriteConflict,
  type FavoriteDevice,
} from "@t3tools/client-runtime/qh-favorites";
import type {
  FavoriteExchange,
  FavoriteFrame,
  FavoritePair,
  FavoriteReply,
} from "@t3tools/contracts/qhFavorites";
import type { favoriteReplica } from "./qhFavoriteReplica";

export type Comparison = { readonly id: string; readonly choices: FavoriteConflict };
export type Resolution = { readonly id: string; readonly device: FavoriteDevice };
export type FavoriteReport =
  | { status: "waiting" | "retry" | "sent" | "synced" | "paused" | "blocked"; comparison?: never }
  | { status: "conflict"; comparison: Comparison };

export function favoriteSession(
  pair: FavoritePair,
  device: FavoriteDevice,
  replica: ReturnType<typeof favoriteReplica>,
  exchange: (input: FavoriteExchange, signal: AbortSignal) => Promise<FavoriteReply | null>,
) {
  let local: { version: string; frame: FavoriteFrame } | undefined;
  let peer: { version: string; frame: FavoriteFrame } | undefined;
  let delivered = false;
  return async (signal: AbortSignal, choice?: Resolution): Promise<FavoriteReport> => {
    const frame = replica.current();
    if (!frame || signal.aborted) return { status: "waiting" };
    if (!local || !sameFrame(local.frame, frame)) {
      local = { version: randomUUID(), frame };
      delivered = false;
    }
    const { version } = local;
    const result = await exchange(
      {
        source: pair[device],
        target: device === "desktop" ? pair.laptop : pair.desktop,
        version,
        ...(delivered ? {} : { frame }),
        ...(peer ? { seen: peer.version } : {}),
      },
      signal,
    );
    if (!result || signal.aborted) return { status: "waiting" };
    if (result.state === "denied") return { status: "blocked" };
    delivered = result.state !== "resend";
    if (!delivered || !sameFrame(replica.current(), frame)) return { status: "retry" };
    if (result.state === "waiting") {
      peer = undefined;
      return { status: "waiting" };
    }
    if (result.frame && result.version) peer = { version: result.version, frame: result.frame };
    if (!peer || result.version !== peer.version) {
      peer = undefined;
      return { status: "retry" };
    }
    const id = version + "/" + peer.version;
    const decision = reconcileFavorites(
      device,
      frame,
      peer.frame,
      choice?.id === id ? choice.device : undefined,
    );
    if (decision.conflict)
      return { status: "conflict", comparison: { id, choices: decision.conflict } };
    if (!sameFrame(frame, decision.next)) {
      replica.commit(frame, decision.next);
      return { status: "retry" };
    }
    return { status: sameFrame(peer.frame, frame) ? "synced" : "sent" };
  };
}
