import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";

// Only explicit durable preferences from the newly submitted composer. No transcript,
// quoted reply, clipboard file, model output, inference or provider call is needed.
const lasting =
  /(?:从今(?:天)?(?:开始|起)|从现在(?:开始|起)|今后|以后|往后|后续(?:所有|每|都|统一)|每次|一律|统一(?:使用|采用|按|用|要求|保存|放|放在|设|改|命名|生成)|(?:默认|始终|长期|永久)(?:都|请|只|要|不|优先|使用|用|以|把|按|开启|关闭|保持|采用|保留|将|输出|放|保存|写|发|设置|选择|给|规则)|(?:全局|项目)(?:要求|约定|规范|规则|惯例|偏好)|(?:本|这个|整个)项目(?:中|里|内|下)?(?:都|一概|不要|禁止|只|必须|优先|用|不能|应当|一律|统一)|记住(?:这|以后|我|，|,)|\b(?:from now on|going forward|for this project always|by default|always use|never use|project[- ]wide rule)\b)/i;
const reject =
  /(?:\?|？|比如|举例|举个例|请翻译|以下是|下面是|原文|示例|引用|仅(?:本次|限本次)|只(?:有)?这次|这一次|这次先|临时|仅限本|暂时|下次再|以后再|或许|要不要|是不是|考虑一下|假设|请问|如何|为什么|能不能|不(?:用|要|需|必).{0,8}(?:记住|写入|记录|存档|保存到|提醒|提示)|项目\.md|AGENTS(?:\.md)?|:\/\/|[<>]|[A-Za-z]:[\\/]|邮箱|密码|凭据|令牌|私钥|验证码|密钥|token\b|passw(?:or)?d|secret|api.?key|bearer|sk-[\w-]{8}|[\w.+-]+@[\w.-]+\.\w+|\b(?:example|suppose|temporary|just this once|do not save)\b)/i;
export function qhDurableRules(prompt: string) {
  if (
    !prompt ||
    prompt.length > 1600 ||
    /~~~|[\x60]{3}|^\s*(?:>|\/|【|文件内容|原文|引文|示例|以下是)/m.test(prompt)
  )
    return [];
  const seen = new Set<string>();
  for (const row of prompt.split(/\r?\n|(?<=[。！？!?；;])|(?<=\.)\s+/)) {
    const text = row
      .trim()
      .replace(/^(?:[-*+•]|\d+[.、])\s*/, "")
      .trim();
    if (
      text.length < 7 ||
      text.length > 320 ||
      !lasting.test(text) ||
      reject.test(text) ||
      /["“”『』「」]|[\u0000-\u001f]/u.test(text)
    )
      continue;
    if (
      /(?:以后|往后|后续|每次).{0,5}(?:怎么|看看|再说|就这样|这样吧|再决定|方便的话|有空)/.test(
        text,
      )
    )
      continue;
    if (
      !/(?:都|优先|默认|记住|规则|要求|约定|希望|规范|偏好|每次|请|要|始终|一律|统一|总是|用|按|不要|严禁|禁止|不许|只|保存|保留|避免|输出|命名|从今|必须|不要|保持|不再|检查|先|放在)|\b(?:use|always|never|should|keep|do not|default)\b/i.test(
        text,
      )
    )
      continue;
    seen.add(text);
    if (seen.size >= 3) break;
  }
  return [...seen];
}
export interface QhRuleIdea {
  readonly key: string;
  readonly projectId: ProjectId;
  readonly text: string;
}
const pending = new Map<string, QhRuleIdea[]>();
const listeners = new Set<() => void>();
const dismissed = new Set<string>();
const notify = () => {
  for (const listener of listeners) listener();
};
export function subscribeRuleIdeas(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function qhRuleIdea(thread: ScopedThreadRef, projectId: ProjectId) {
  const list = pending.get(scopedThreadKey(thread));
  return list?.find((item) => item.projectId === projectId) ?? null;
}
export function dismissQhRule(thread: ScopedThreadRef, idea: QhRuleIdea) {
  const id = scopedThreadKey(thread);
  const next = pending.get(id)?.filter((item) => item !== idea);
  if (next?.length) pending.set(id, next);
  else pending.delete(id);
  dismissed.add(idea.key);
  if (dismissed.size > 80) dismissed.delete(dismissed.values().next().value!);
  notify();
}
// Window-local only; a submitted message is never pulled out of a different conversation.
export function suggestQhRule(thread: ScopedThreadRef, projectId: ProjectId, prompt: string) {
  const values = qhDurableRules(prompt);
  if (!values.length) return;
  const id = scopedThreadKey(thread);
  const list = pending.get(id) ?? [];
  for (const text of values) {
    const key = JSON.stringify([
      thread.environmentId,
      projectId,
      text
        .normalize("NFKC")
        .replace(/\s|[。.!！]$/g, "")
        .toLowerCase(),
    ]);
    if (!dismissed.has(key) && !list.some((item) => item.key === key) && list.length < 5)
      list.push({ key, projectId, text });
  }
  if (!list.length) return;
  pending.set(id, list);
  if (pending.size > 32) pending.delete(pending.keys().next().value!);
  notify();
}
