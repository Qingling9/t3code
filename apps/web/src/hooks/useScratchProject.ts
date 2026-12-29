import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { quickThreadModelSelection } from "@t3tools/client-runtime/model-traits";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { getMessages, msg } from "gt-react";
import { useContext } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { getClientSettings } from "./useSettings";
import { projectEnvironment } from "~/state/projects";
import { type NewThreadHandler, useNewThreadHandler } from "./useHandleNewThread";

async function reportScratchFailure(error: unknown, title?: string) {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: title ?? m(msg("Could not start without a project")),
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

type ScratchEnvironment = Pick<EnvironmentPresentation, "connection" | "serverConfig"> & {
  readonly environmentId: EnvironmentId;
};

export function createScratchProjectActions(input: {
  readonly environments: () => Iterable<ScratchEnvironment>;
  readonly primaryEnvironmentId: () => EnvironmentId | null;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly handleNewThread: NewThreadHandler;
}) {
  const scratchWorkspaceRootFor = (environmentId: EnvironmentId | null): string | null => {
    let environment: ScratchEnvironment | undefined;
    for (const entry of input.environments()) {
      if (entry.environmentId === environmentId) environment = entry;
    }
    return availableScratchWorkspaceRoot(environment?.connection.phase, environment?.serverConfig);
  };

  // The primary (local) environment wins; `fallback` only applies when it offers no scratch root.
  const scratchEnvironmentId = (fallback: EnvironmentId | null): EnvironmentId | null => {
    const primary = input.primaryEnvironmentId();
    if (primary !== null && scratchWorkspaceRootFor(primary) !== null) return primary;
    if (fallback !== null && scratchWorkspaceRootFor(fallback) !== null) return fallback;
    const offering = [...input.environments()].filter(
      (entry) => scratchWorkspaceRootFor(entry.environmentId) !== null,
    );
    return offering.length === 1 ? (offering[0]?.environmentId ?? null) : null;
  };

  const openScratchProject = async (
    environmentId: EnvironmentId,
    failureTitle?: string,
  ): Promise<EnvironmentProject | null> => {
    const command = projectEnvironment.openScratch;
    const result = await runAtomCommand(
      input.registry,
      command,
      { environmentId, input: {} },
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      await reportScratchFailure(squashAtomCommandFailure(result), failureTitle);
    }
    return null;
  };

  const startScratchThread = async (environmentId: EnvironmentId) => {
    const project = await openScratchProject(environmentId);
    if (project) {
      await input
        .handleNewThread(scopeProjectRef(project.environmentId, project.id))
        .catch((error: unknown) => reportScratchFailure(error));
    }
  };

  const startQuickThread = async () => {
    const environmentId = input.primaryEnvironmentId() ?? scratchEnvironmentId(null);
    const m = await getMessages();
    const unavailable = (description: string) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not start without a project")),
          description,
        }),
      );
    };
    if (!environmentId || scratchWorkspaceRootFor(environmentId) === null) {
      unavailable(m(msg("No machine available")));
      return;
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      unavailable(m(msg("This connection cannot change threads.")));
      return;
    }
    const config = serverEnvironment.configValueAtom(environmentId);
    if (!input.registry.get(config)?.qhTemporaryThreads) {
      unavailable(m(msg("This environment does not support temporary threads.")));
      return;
    }
    const project = await openScratchProject(environmentId);
    if (!project) return;
    // Scratch creation may have waited for a reconnect. Read the current, environment-scoped
    // catalog rather than the initial provider list stored in the connection config.
    const current = input.registry.get(config);
    if (
      !current?.qhTemporaryThreads ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      unavailable(m(msg("This connection cannot change threads.")));
      return;
    }
    const providers =
      input.registry.get(serverEnvironment.providersValueAtom(environmentId)) ?? current.providers;
    const preferences =
      current.settings.providerModelPreferences ?? getClientSettings().providerModelPreferences;
    const available = providerInstanceEntriesFor(providers, current.settings, project.id)
      .filter(
        (entry) =>
          isProviderInstancePickerReady(entry) &&
          entry.installed &&
          entry.snapshot.enabled &&
          entry.snapshot.auth.status !== "unauthenticated",
      )
      .map((entry) => {
        const hidden = preferences[entry.instanceId]?.hiddenModels;
        return hidden?.length
          ? {
              ...entry.snapshot,
              models: entry.models.filter((model) => !hidden.includes(model.slug)),
            }
          : entry.snapshot;
      });
    const selection = quickThreadModelSelection(available, Date.now());
    const opened = await input
      .handleNewThread(scopeProjectRef(environmentId, project.id), {
        envMode: "local",
        quickThread: { selection },
      })
      .catch((error: unknown) => reportScratchFailure(error));
    if (opened && !selection) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("No GPT model is available. Check the model before sending.")),
        }),
      );
    }
  };

  return {
    scratchWorkspaceRootFor,
    scratchEnvironmentId,
    openScratchProject,
    startScratchThread,
    startQuickThread,
  };
}

export function useScratchProject() {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const registry = useContext(RegistryContext);
  const handleNewThread = useNewThreadHandler();
  return createScratchProjectActions({
    environments: () => environments,
    primaryEnvironmentId: () => primaryEnvironmentId,
    registry,
    handleNewThread,
  });
}
