import { connectLinkedEnvironment } from "@t3tools/client-runtime/linked-thread";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import { useGT } from "gt-react";
import { toastManager } from "../components/ui/toast";
import { environmentCatalog } from "../connection/catalog";
import { connectPairing, reachesEnvironment } from "../connection/onboarding";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironment, readPrimaryEnvironmentId } from "../state/environments";
import { peerLinkEnvironment } from "../state/peerLinks";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";

const quiet = { reportFailure: false, reportDefect: false } as const;

function selectedPeer(
  id: string,
  links: ReadonlyArray<Pick<PeerLinkSummary, "environmentId" | "status" | "access" | "label">>,
) {
  return links.find(
    (link) =>
      link.environmentId === id && link.status === "reachable" && link.access === "full-access",
  );
}

/** A local launch chooses existing full-access links. Addresses and credentials come only from T3. */
export function useConnectSelectedPeers() {
  const gt = useGT();
  const list = useAtomQueryRunner(peerLinkEnvironment.list, { ...quiet, refresh: true });
  const request = useAtomCommand(peerLinkEnvironment.pairClient, quiet);
  const reaches = useAtomCommand(reachesEnvironment, quiet);
  const pair = useAtomCommand(connectPairing, quiet);
  const saved = (id: EnvironmentId) =>
    appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.has(id);
  const failed = (label?: string) =>
    toastManager.add({
      type: "error",
      title: gt`Could not add backend`,
      description: label ?? gt`Failed to add backend.`,
    });
  return async ([source, ...targets]: readonly string[]) => {
    const via = readPrimaryEnvironmentId();
    if (!via || window.desktopBridge?.isCustomFrontend?.() !== false) return;
    const primary = readEnvironment(via);
    if (
      primary?.entry.target._tag !== "PrimaryConnectionTarget" ||
      primary.connection.phase !== "connected" ||
      primary.serverConfig?.environment.environmentId !== source ||
      !appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady
    )
      return;
    const result = await list({ environmentId: via, input: {} });
    if (result._tag !== "Success") {
      failed();
      return;
    }
    for (const id of targets) {
      const link = selectedPeer(id, result.value.links);
      if (!link || id === source) {
        failed();
        continue;
      }
      const { environmentId, label } = link;
      // Never replace, enable, or change an existing saved connection, even one that is offline.
      if (saved(environmentId)) continue;
      try {
        const outcome = await connectLinkedEnvironment({
          label,
          requestPairing: async () => {
            if (!appAtomRegistry.get(peerLinkEnvironment.pairClient.permissionAtom(via)))
              return null;
            const grant = await request({ environmentId: via, input: { environmentId } });
            return grant._tag === "Success" && grant.value.environmentId === environmentId
              ? grant.value
              : null;
          },
          reaches: async (host) => {
            const check = await reaches({ host, environmentId });
            return check._tag === "Success" && check.value;
          },
          pair: async ({ host, pairingCode }) => {
            if (saved(environmentId) || readPrimaryEnvironmentId() !== via) return false;
            const connected = await pair({
              host,
              pairingCode,
              expectedEnvironmentId: environmentId,
            });
            return connected._tag === "Success";
          },
        });
        if (outcome.type === "connected") {
          toastManager.add({ type: "success", title: gt`Backend added`, description: label });
        } else failed(label);
      } catch {
        failed(label);
      }
    }
  };
}
