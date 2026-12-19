import { compareSemverVersions } from "@t3tools/shared/semver";
import {
  collectServerUpdateTargets,
  type UpdateEverythingMachine,
} from "../components/sidebar/updateEverything.logic";

export const isQh = (version: string) => /^\d+\.\d+\.\d+-qh\.[1-9]\d*$/.test(version);

export function qhTargets(machines: readonly UpdateEverythingMachine[], target: string) {
  if (!isQh(target)) return [];
  const earlier = machines.filter((machine) => {
    const version = machine.serverConfig?.environment.serverVersion ?? "";
    return isQh(version) && compareSemverVersions(version, target) < 0;
  });
  return collectServerUpdateTargets(earlier, target).targets.filter(
    (entry) => entry.selfUpdate === "desktop-managed" && entry.desktopAppUpdate,
  );
}
