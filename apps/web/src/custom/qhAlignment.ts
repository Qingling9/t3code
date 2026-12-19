import { isQhVersion as isQh } from "@t3tools/shared/cliRelease";
import { compareSemverVersions } from "@t3tools/shared/semver";
import {
  collectServerUpdateTargets,
  type UpdateEverythingMachine,
} from "../components/sidebar/updateEverything.logic";

export function officialReleaseTag(release: unknown): string | null {
  if (
    typeof release !== "object" ||
    release === null ||
    !("draft" in release) ||
    release.draft !== false ||
    !("prerelease" in release) ||
    release.prerelease !== false ||
    !("tag_name" in release) ||
    typeof release.tag_name !== "string" ||
    !/^v\d+\.\d+\.\d+$/.test(release.tag_name) ||
    !("html_url" in release) ||
    release.html_url !== "https://github.com/pingdotgg/t3code/releases/tag/" + release.tag_name
  )
    return null;
  return release.tag_name;
}

/** Only a manual check consults the upstream release. A failure cannot block a QH update. */
export async function latestOfficialTag(): Promise<string | null> {
  try {
    const response = await fetch("https://api.github.com/repos/pingdotgg/t3code/releases/latest", {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? officialReleaseTag(await response.json()) : null;
  } catch {
    return null;
  }
}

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
