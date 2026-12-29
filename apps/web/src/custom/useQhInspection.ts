import { useAtomValue } from "@effect/atom-react";
import {
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";

export function useQhInspection(environmentId: EnvironmentId) {
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (cfg) => cfg?.qhContext === true,
  );
  const host = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const files = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const thread = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return { supported, allowed: host && files && thread };
}
