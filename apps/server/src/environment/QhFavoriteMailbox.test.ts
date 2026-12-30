import { expect, it } from "@effect/vitest";
import { AuthEnvironmentMaintainScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { FavoriteExchange } from "@t3tools/contracts/qhFavorites";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { favoriteMailbox } from "./QhFavoriteMailbox.ts";

const desktop = EnvironmentId.make("desktop");
const laptop = EnvironmentId.make("laptop");
const laptopSession = AuthSessionId.make("paired");
const link = { desktop, laptop, laptopSession };
const scopes = [AuthEnvironmentMaintainScope, AuthSettingsWriteScope] as const;
const owner = {
  method: "bearer-access-token" as const,
  sessionId: AuthSessionId.make("local"),
  subject: "desktop-bootstrap",
  scopes,
};
const remote = {
  method: "dpop-access-token" as const,
  sessionId: laptopSession,
  subject: "desktop",
  scopes,
};
const empty = { models: null, presets: [] };
const frame = {
  desktopOrigin: "a",
  laptopOrigin: null,
  desktop: 1,
  laptop: 0,
  common: null,
  value: empty,
};
const input = { source: desktop, target: laptop, version: "head", frame };
const ping = {
  source: laptop,
  target: desktop,
  version: "second",
  frame: { ...frame, desktopOrigin: null, laptopOrigin: "b", desktop: 0, laptop: 1 },
};

it.effect(
  "limits the paired mailbox to its two exact sessions and drops stale advertisements",
  () =>
    Effect.gen(function* () {
      expect(favoriteMailbox(laptop, { desktop, laptop })?.capabilities(owner)).toEqual({
        qhFavoritePair: { desktop, laptop },
      });
      expect(favoriteMailbox(desktop, { desktop, laptop })).toBeUndefined();
      expect(favoriteMailbox(laptop, { desktop, laptop })?.capabilities(remote)).toEqual({});
      const host = favoriteMailbox(desktop, link)!;
      expect(host.capabilities(remote)).toEqual({ qhFavoriteExchange: true });
      expect(yield* host.exchange(owner, input)).toEqual({ state: "waiting" });
      for (const other of [
        { ...remote, sessionId: AuthSessionId.make("not-paired") },
        { ...remote, scopes: [AuthSettingsWriteScope] },
        { ...remote, method: owner.method },
      ] as const) {
        expect(yield* host.exchange(other, ping)).toEqual({ state: "denied" });
      }
      expect(yield* host.exchange(remote, input)).toEqual({ state: "denied" });
      expect(yield* host.exchange(owner, ping)).toEqual({ state: "denied" });
      expect(yield* host.exchange(remote, ping)).toEqual({
        state: "ready",
        version: "head",
        frame,
      });
      expect(
        yield* host.exchange(owner, {
          source: desktop,
          target: laptop,
          version: "head",
          seen: "second",
        }),
      ).toEqual({ state: "ready", version: "second" });
      yield* TestClock.adjust("36 seconds");
      expect(yield* host.exchange(owner, input)).toEqual({ state: "waiting" });
      expect(
        yield* host.exchange(remote, { source: laptop, target: desktop, version: "second" }),
      ).toEqual({ state: "resend" });
    }),
);

it("rejects arbitrary provider options and oversized lists", () => {
  const validate = Schema.is(FavoriteExchange);
  expect(validate(input)).toBe(true);
  const preset = {
    model: "a",
    instanceId: "codex",
    options: [{ id: "not-an-effort", value: "test" }],
  };
  expect(
    validate({ ...input, frame: { ...frame, value: { models: [], presets: [preset] } } }),
  ).toBe(false);
  expect(
    validate({
      ...input,
      frame: {
        ...frame,
        value: {
          models: Array.from({ length: 129 }, () => ({ model: "a", instanceId: "codex" })),
          presets: [],
        },
      },
    }),
  ).toBe(false);
});
