// The T3 baseline is independent of the QH product version as of QH 1.0.
export const qhUpstreamTag = "v0.1.17";

export function t3VersionForComparison(version: string) {
  if (/^[1-9]\d*\.\d+\.\d+-qh\.[1-9]\d*$/.test(version)) return qhUpstreamTag.slice(1);
  return version.replace(/[-+].*$/, "");
}

export function qhProductVersion(version: string) {
  const normalized = version.replace(/^v/, "");
  return /^([1-9]\d*\.\d+\.\d+)-qh\.[1-9]\d*$/.exec(normalized)?.[1] ?? normalized;
}
