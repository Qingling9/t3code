// The production build injects names from the same Git comparison as the summary.
// A test or a source checkout without upstream history has no index.
declare const __QH_IDENTICAL_FILES__: readonly (readonly [string, string])[];
export const identical =
  typeof __QH_IDENTICAL_FILES__ === "undefined" ? [] : __QH_IDENTICAL_FILES__;
