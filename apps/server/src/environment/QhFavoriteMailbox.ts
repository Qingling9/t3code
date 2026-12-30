import { AuthEnvironmentMaintainScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { AuthSessionId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type FavoriteExchange,
  type FavoriteFrame,
  FavoritePair,
  type FavoriteReply,
} from "@t3tools/contracts/qhFavorites";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";

const Link = Schema.Struct({
  ...FavoritePair.fields,
  laptopSession: Schema.optionalKey(AuthSessionId),
});
const decodeLink = Schema.decodeEffect(Schema.fromJsonString(Link));
type Sender = Pick<AuthenticatedSession, "method" | "sessionId" | "subject" | "scopes">;
type Published = { version: string; frame: FavoriteFrame; at: number };

export function favoriteMailbox(host: EnvironmentId, link: typeof Link.Type) {
  const { desktop, laptop, laptopSession } = link;
  if (
    desktop === laptop ||
    (host !== desktop && host !== laptop) ||
    (host === desktop && !laptopSession)
  )
    return undefined;
  const pair: FavoritePair = { desktop, laptop };
  const slots = new Map<EnvironmentId, Published>();
  const source = (session: Sender) => {
    if (
      !session.scopes.includes(AuthEnvironmentMaintainScope) ||
      !session.scopes.includes(AuthSettingsWriteScope)
    )
      return null;
    if (session.subject === "desktop-bootstrap") return host;
    return host === desktop &&
      session.method === "dpop-access-token" &&
      session.sessionId === laptopSession
      ? laptop
      : null;
  };
  return {
    capabilities: (session: Sender) => {
      const device = source(session);
      return {
        ...(device === host ? { qhFavoritePair: pair } : {}),
        ...(device && host === desktop ? { qhFavoriteExchange: true } : {}),
      };
    },
    // The relay is ephemeral. Neither machine can write the other computer's stored preferences.
    exchange: Effect.fn("ServerEnvironment.exchangeFavorites")(function* (
      session: Sender,
      input: FavoriteExchange,
    ) {
      const denied: FavoriteReply = { state: "denied" };
      const sender = source(session);
      const other = sender === desktop ? laptop : desktop;
      if (host !== desktop || !sender || input.source !== sender || input.target !== other)
        return denied;
      const now = yield* Clock.currentTimeMillis;
      const current = slots.get(sender);
      const frame = input.frame ?? (current?.version === input.version ? current.frame : undefined);
      if (!frame) return { state: "resend" } as const;
      slots.set(sender, { frame, version: input.version, at: now });
      const peer = slots.get(other);
      if (!peer || now < peer.at || now - peer.at > 35000) {
        slots.delete(other);
        return { state: "waiting" } as const;
      }
      return {
        state: "ready",
        version: peer.version,
        ...(input.seen === peer.version ? {} : { frame: peer.frame }),
      } as const;
    }),
  };
}
export type FavoriteMailbox = NonNullable<ReturnType<typeof favoriteMailbox>>;

export const loadFavoriteMailbox = Effect.fn("ServerEnvironment.loadFavoriteMailbox")(
  function* (host: EnvironmentId, path: string) {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(path);
    if (info.type !== "File" || info.size > 2048n) return undefined;
    const contents = yield* fs.readFileString(path);
    const link = yield* decodeLink(contents);
    return favoriteMailbox(host, link);
  },
  Effect.orElseSucceed(() => undefined),
);
