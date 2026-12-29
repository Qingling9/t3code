import type { AgentToolsSkill, ThreadToolOverrides } from "@t3tools/contracts/agentTools";

export function qhChangeSkill(
  current: ThreadToolOverrides,
  skill: AgentToolsSkill,
): ThreadToolOverrides | null {
  const id = skill.name.trim().toLowerCase();
  if (!id || id === "__proto__" || id === "constructor" || id === "prototype") return null;
  // Only one name changes. Keep every sibling override, including MCP settings,
  // and return to inheritance when the desired value is the project default.
  const next = Object.entries(current.skills ?? {}).filter(([key]) => key.toLowerCase() !== id);
  const enabled = !skill.enabled;
  if (enabled !== skill.settingsEnabled) next.push([skill.name, enabled]);
  return {
    ...(current.mcpServers === undefined ? {} : { mcpServers: current.mcpServers }),
    ...(next.length ? { skills: Object.fromEntries(next) } : {}),
  };
}
export function qhSkillDriverSupportsOverrides(driver: string | undefined) {
  return driver === "codex" || driver === "claudeAgent";
}
