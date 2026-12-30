import * as Schema from "effect/Schema";
import { EnvironmentId, NonNegativeInt } from "./baseSchemas.ts";

export const FavoritePair = Schema.Struct({
  desktop: EnvironmentId,
  laptop: EnvironmentId,
});
export type FavoritePair = typeof FavoritePair.Type;

// Only a favorite identity, reasoning selection and speed can cross the wire.
const name = Schema.NonEmptyString.check(
  Schema.isMaxLength(192),
  Schema.isPattern(/^[^\u0000-\u001f\u007f]+$/),
);
const ref = { instanceId: name, model: name };
const effort = Schema.Literals([
  "reasoningEffort",
  "effort",
  "reasoning",
  "variant",
  "reasoning_effort",
  "thinking_level",
  "thought_level",
  "thinking",
]);
const option = Schema.Union([
  Schema.Struct({ id: effort, value: Schema.Union([name, Schema.Boolean]) }),
  Schema.Struct({ id: Schema.Literal("serviceTier"), value: name }),
  Schema.Struct({ id: Schema.Literal("fastMode"), value: Schema.Boolean }),
]);
export const FavoriteData = Schema.Struct({
  models: Schema.NullOr(Schema.Array(Schema.Struct(ref)).check(Schema.isMaxLength(128))),
  presets: Schema.Array(
    Schema.Struct({
      ...ref,
      options: Schema.Array(option).check(Schema.isMaxLength(10)),
    }),
  ).check(Schema.isMaxLength(128)),
});
export type FavoriteData = typeof FavoriteData.Type;

const origin = Schema.NullOr(Schema.NonEmptyString.check(Schema.isMaxLength(64)));
export const FavoriteFrame = Schema.Struct({
  desktopOrigin: origin,
  laptopOrigin: origin,
  desktop: NonNegativeInt,
  laptop: NonNegativeInt,
  common: Schema.NullOr(FavoriteData),
  value: FavoriteData,
});
export type FavoriteFrame = typeof FavoriteFrame.Type;

const version = Schema.NonEmptyString.check(Schema.isMaxLength(96));
export const FavoriteExchange = Schema.Struct({
  source: EnvironmentId,
  target: EnvironmentId,
  version,
  seen: Schema.optionalKey(version),
  frame: Schema.optionalKey(FavoriteFrame),
});
export type FavoriteExchange = typeof FavoriteExchange.Type;
export const FavoriteReply = Schema.Struct({
  state: Schema.Literals(["denied", "resend", "waiting", "ready"]),
  version: Schema.optionalKey(version),
  frame: Schema.optionalKey(FavoriteFrame),
});
export type FavoriteReply = typeof FavoriteReply.Type;
