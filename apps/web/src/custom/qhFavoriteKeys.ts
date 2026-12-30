import { ProviderOptionSelection } from "@t3tools/contracts/model";
import * as Schema from "effect/Schema";

export const listKey = "ql.favoriteModels.v1";
export const presetKey = "qh.favoritePresets.v1";
const identity = { instanceId: Schema.String, model: Schema.String };
export const favoriteList = Schema.NullOr(Schema.Array(Schema.Struct(identity)));
export const presets = Schema.Array(
  Schema.Struct({ ...identity, options: Schema.Array(ProviderOptionSelection) }),
);
