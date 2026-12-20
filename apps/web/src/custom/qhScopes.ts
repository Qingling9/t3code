export const scopes = [
  ["mobile", /^apps\/mobile(?:-nitro)?\//],
  [
    "sharing",
    /\/(_chat\.settings\.(access|connections)|ConnectionsSettings|AuthorizedClientsSettings|LinkedEnvironmentsSettings|EnvironmentsMap|ConnectDeviceApproval)|\/(peer|guest|relay|auth|tailscale|ssh)\/|T3Connect|DirectEndpoints|ConnectionCatalog|connectionCatalog|Tailscale|[Qq]hLinkedClients|DesktopWebLink|DesktopClerk|[Cc]odexAuthHandoff|providerAuthReturnUrl/,
  ],
  ["hierarchy", /Hierarchy|ChatView/],
  ["usage", /[Qq]uota|[Uu]sage|\/http\.ts|\/server\.ts/],
  ["controls", /DeviceCustomization|BranchToolbar|QuickModel|ChatComposer/],
  ["branding", /assets\/|public\/|branding|Logo|SidebarChrome|icon\.|index\.html|BuildStamp/],
  [
    "desktop",
    /[Uu]pdate|[Rr]elease|[Dd]esktop|windowsNoConsole|native\/resource-monitor\/|apps\/server\/src\/bin\.ts$|qhManifest|[Qq]h(Settings|Alignment|Diff|File|Identical|Scopes|Official|Latest)|settingsSearch|SettingsSidebar|SettingsScope|settings\.qh|versionSkew|routeTree|vite\.config/,
  ],
  ["terminal", /terminal/i],
  [
    "source",
    /\/(git|vcs|sourceControl|source-control-[^/]+|pullRequest|review)\/|GitDiff|GitPanel/,
  ],
  ["orchestration", /\/(orchestration-v2|persistence|scheduling|scheduledTasks|workflows)\//],
  ["providers", /\/(provider|provider-[^/]+|effect-acp|effect-codex-app-server|mcp|mcpApps)\//],
  ["other", /.*/],
] as const;

export const scopeFor = (path: string) =>
  scopes.find(([, pattern]) => pattern.test(path))?.[0] ?? "other";
