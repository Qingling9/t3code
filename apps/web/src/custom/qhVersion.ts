// The T3 baseline is independent of the QH product version as of QH 1.0.
export const qhUpstreamTag = "v0.1.18";

export function t3VersionForComparison(version: string) {
  // A remote QH on the previous T3 base can stay connected during a rolling update.
  if (/^1\.[01]\.\d+-qh\.[1-9]\d*$/.test(version)) return "0.1.17";
  if (/^[1-9]\d*\.\d+\.\d+-qh\.[1-9]\d*$/.test(version)) return qhUpstreamTag.slice(1);
  return version.replace(/[-+].*$/, "");
}

export function qhProductVersion(version: string) {
  const normalized = version.replace(/^v/, "");
  return /^([1-9]\d*\.\d+\.\d+)-qh\.[1-9]\d*$/.exec(normalized)?.[1] ?? normalized;
}
