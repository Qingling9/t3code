/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly QH_MANIFEST: ReturnType<typeof import("../../vite/qhManifest").qhManifest>;
  readonly QH_CONNECT_CONFIGURED: boolean;
  readonly VITE_CUSTOM_BUILT_AT?: string;
}
