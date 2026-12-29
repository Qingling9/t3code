import { describe, it, expect } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { qhChangeSkill, qhSkillDriverSupportsOverrides } from "./qhSkillSwitch";
import { qhDurableRules, qhRuleIdea, suggestQhRule, dismissQhRule } from "./qhRuleSuggestions";

describe("QH instruction sources", () => {
  it("keeps every other override while disabling a skill, and restores project inheritance", () => {
    const defaults = { mcpServers: { other: false }, skills: { some: false } };
    const skill = { name: "Example", providers: [], settingsEnabled: true, enabled: true };
    const next = qhChangeSkill(defaults, skill);
    expect(next).toEqual({ ...defaults, skills: { ...defaults.skills, Example: false } });
    expect(
      qhChangeSkill(
        { ...defaults, skills: { some: false, eXample: false } },
        { ...skill, enabled: false },
      ),
    ).toEqual(defaults);
    expect(qhChangeSkill({}, { ...skill, settingsEnabled: false, enabled: false })).toEqual({
      skills: { Example: true },
    });
    expect(qhChangeSkill({}, { ...skill, name: "__proto__" })).toBeNull();
    expect(qhSkillDriverSupportsOverrides("codex")).toBe(true);
    expect(qhSkillDriverSupportsOverrides("claudeAgent")).toBe(true);
    expect(qhSkillDriverSupportsOverrides("antigravity")).toBe(false);
  });
  it("offers explicit durable rules only, never example prompts, transient instructions or credentials", () => {
    const first = "以后这个项目的周报都按日期命名。";
    const second = "今后请统一使用中文。";
    expect(qhDurableRules(first + "帮我看看。" + first + second)).toEqual([first, second]);
    for (const input of [
      "本次按上次做。",
      "以后再看看吧。",
      "以后应该都用 PDF 吗？",
      "> " + first,
      "比如" + second,
      "每次都使用密码 zzzz。",
      "以后都用这个链接 https://example.com",
      "以后都只是临时存一下",
      "以后都用这条约定，不要记住我的偏好。",
      "AGENTS.md 以后都要变吗？",
      "以后请选择以下示例",
      "以下是附件\n" + first,
      "请翻译“" + first + "”",
      "以后都按这个做？",
      "以后每次都要 [token] token=xxx",
    ]) {
      expect(qhDurableRules(input)).toEqual([]);
    }
  });
  it("queues only once, without moving a suggestion to another environment or project", () => {
    const env = EnvironmentId.make("host");
    const id = ThreadId.make("thread");
    const thread = scopeThreadRef(env, id);
    const other = scopeThreadRef(EnvironmentId.make("other"), id);
    const project = ProjectId.make("p");
    const rule = "以后报告都按项目和日期命名。";
    suggestQhRule(thread, project, rule);
    suggestQhRule(thread, project, rule);
    const idea = qhRuleIdea(thread, project)!;
    expect(idea.text).toBe(rule);
    expect(qhRuleIdea(other, project)).toBeNull();
    expect(qhRuleIdea(thread, ProjectId.make("z"))).toBeNull();
    dismissQhRule(thread, idea);
    suggestQhRule(thread, project, rule);
    expect(qhRuleIdea(thread, project)).toBeNull();
  });
});
