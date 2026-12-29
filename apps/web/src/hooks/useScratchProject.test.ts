import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import * as runtime from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as session from "../state/session";
import { toastManager } from "../components/ui/toast";

import { createScratchProjectActions } from "./useScratchProject";

const local = "local" as EnvironmentId;
const remote = "remote" as EnvironmentId;
const other = "other" as EnvironmentId;

function scratchEnvironment(environmentId: EnvironmentId, scratchWorkspaceRoot: string | null) {
  return {
    environmentId,
    connection: { phase: "connected" },
    serverConfig: { scratchWorkspaceRoot },
  } as never;
}

function actions(
  primary: EnvironmentId | null,
  localRoot: string | null,
  remoteRoot: string | null = "/remote/scratch",
) {
  const environments = [
    scratchEnvironment(local, localRoot),
    scratchEnvironment(remote, remoteRoot),
    scratchEnvironment(other, "/other/scratch"),
  ];
  return createScratchProjectActions({
    environments: () => environments,
    primaryEnvironmentId: () => primary,
    registry: AtomRegistry.make(),
    handleNewThread: async () => null,
  });
}

describe("scratchEnvironmentId", () => {
  it("prefers the primary environment over the one on screen", () => {
    expect(actions(local, "/local/scratch").scratchEnvironmentId(remote)).toBe(local);
    expect(actions(local, "/local/scratch").scratchEnvironmentId(null)).toBe(local);
  });
});

describe("startQuickThread", () => {
  it("never creates an ordinary draft on a legacy or read-only host, even when permissions change during scratch creation", async () => {
    const registry = AtomRegistry.make();
    using permission = vi.spyOn(session, "readEnvironmentScope").mockReturnValue(false);
    using command = vi
      .spyOn(runtime, "runAtomCommand")
      .mockResolvedValue(AsyncResult.success({ environmentId: local, id: "scratch" }));
    using toast = vi.spyOn(toastManager, "add").mockReturnValue("error");
    const handleNewThread = vi.fn(async () => null);
    const { startQuickThread } = createScratchProjectActions({
      environments: () => [
        scratchEnvironment(local, "/scratch"),
        scratchEnvironment(remote, "/remote"),
      ],
      primaryEnvironmentId: () => local,
      registry,
      handleNewThread,
    });
    using read = vi.spyOn(registry, "get").mockReturnValue({ qhTemporaryThreads: true });
    await startQuickThread();
    permission.mockReturnValue(true);
    read.mockReturnValueOnce({});
    await startQuickThread();
    expect(command).not.toHaveBeenCalled();
    permission.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await startQuickThread();
    expect(command).toHaveBeenCalledOnce();
    expect(handleNewThread).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(3);
  });

  it("reads the refreshed GPT catalog and respects the host's hidden models before showing the new draft", async () => {
    const registry = AtomRegistry.make();
    using _permission = vi.spyOn(session, "readEnvironmentScope").mockReturnValue(true);
    using _command = vi
      .spyOn(runtime, "runAtomCommand")
      .mockResolvedValue(AsyncResult.success({ environmentId: local, id: "scratch" }));
    const handleNewThread = vi.fn(async () => null);
    const { startQuickThread } = createScratchProjectActions({
      environments: () => [scratchEnvironment(local, "/scratch")],
      primaryEnvironmentId: () => local,
      registry,
      handleNewThread,
    });
    const config = {
      qhTemporaryThreads: true,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerModelPreferences: { codex: { hiddenModels: ["gpt-7"] } },
      },
      providers: [],
    };
    using _read = vi
      .spyOn(registry, "get")
      .mockReturnValueOnce(config)
      .mockReturnValueOnce(config)
      .mockReturnValueOnce([
        {
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
          models: [
            { slug: "gpt-7" },
            {
              slug: "gpt-6.3-astra",
              capabilities: { optionDescriptors: [{ id: "fastMode", type: "boolean" }] },
            },
          ],
        },
      ]);
    await startQuickThread();
    expect(handleNewThread).toHaveBeenCalledExactlyOnceWith(
      { environmentId: local, projectId: "scratch" },
      {
        envMode: "local",
        quickThread: {
          selection: {
            instanceId: "codex",
            model: "gpt-6.3-astra",
            options: [{ id: "fastMode", value: true }],
          },
        },
      },
    );
  });
});
