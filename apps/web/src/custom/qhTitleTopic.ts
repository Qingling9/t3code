// Short, deterministic previews. Never send the conversation to a provider just to suggest a title.
const lowSignal = new Set([
  "这个",
  "那个",
  "我们",
  "可以",
  "继续",
  "就是",
  "现在",
  "之前",
  "需要",
  "一下",
  "一下子",
  "一个",
  "然后",
  "先把",
  "怎么",
  "还是",
  "这是",
  "问题",
  "还有",
  "如果",
  "这样",
  "请帮",
  "帮我",
  "我想",
  "希望",
  "重新",
  "帮忙",
  "我要",
  "能不",
  "不能",
  "如何",
  "处理",
  "改成",
  "更新",
  "内容",
  "请问",
  "能否",
  "这次",
  "给我",
  "再把",
  "看看",
  "是否",
  "麻烦",
  "另外",
  "检查",
  "以及",
  "这些",
  "时候",
  "please",
  "your",
  "from",
  "with",
  "this",
  "that",
  "then",
  "also",
  "will",
  "what",
  "about",
  "and",
  "can",
  "the",
  "for",
  "you",
  "now",
  "again",
  "use",
  "make",
  "how",
]);
const switchCue =
  /^(?:另一个(?:问题|话题)|换(?:一下|个|一个)?(?:话题|主题)|接下来(?:说说|讨论|聊聊|做)|说回|回到|new topic|switch(?:ing)? to)\s*[，。,:：—-]*\s*/iu;
function terms(input: string) {
  const result = new Set<string>();
  const words = input.toLowerCase().match(/[\p{Script=Han}]+|[a-z][a-z0-9+.-]+/gu) ?? [];
  for (const word of words) {
    if (/^[a-z]/.test(word)) {
      if (!lowSignal.has(word)) result.add(word);
      continue;
    }
    for (let i = 0; i < word.length - 1; i++) {
      const pair = word.slice(i, i + 2);
      if (!lowSignal.has(pair)) result.add(pair);
    }
  }
  return result;
}
function preview(text: string) {
  const src = text.trim().slice(0, 640);
  if (
    /(?:https?:|[\\/]|\x60|[a-z0-9]{19}|@|-----|password|token|secret|api[ _-]?key|密码|密钥|令牌|验证码|\d{7})/iu.test(
      src,
    )
  )
    return "";
  const topic =
    src
      .replace(switchCue, "")
      .replace(
        /^(?:我想|请|你能|帮我|我希望|再|你|能不能|麻烦|把|先|给我|帮忙|可以|请问|一下|整理一下)+/u,
        "",
      )
      .trim()
      .split(/[\n。？！;；!?]/u, 1)[0]
      ?.trim() ?? "";
  if (topic.length < 5) return "";
  const clipped = Array.from(topic).slice(0, 36).join("");
  return clipped.length < topic.length ? clipped + "…" : topic;
}

export function qhSuggestTitle(title: string, prompts: readonly string[]): string | null {
  const newest = prompts.at(-1)?.trim() ?? "";
  const proposed = preview(newest);
  if (!title || !proposed || !prompts.length) return null;
  const current = terms(title);
  const recent = terms(proposed);
  if (!current.size || recent.size < 2 || Array.from(current).some((key) => recent.has(key)))
    return null;
  if (switchCue.test(newest)) return proposed;
  // An isolated follow-up is rarely a new subject. Two successive human questions
  // must repeat concrete topic words without referring to the title.
  if (prompts.length < 3) return null;
  const previous = terms(preview(prompts.at(-2) ?? ""));
  if (Array.from(current).some((key) => previous.has(key))) return null;
  const overlap = Array.from(previous).filter((key) => recent.has(key));
  return overlap.length >= 2 ? proposed : null;
}
