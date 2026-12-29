// This preference is conversation metadata. It never touches the tool policy,
// approval mode, or an environment's credentials. Quoting or discussing the
// switch in a message, a file, or an agent's handoff has no effect.
export function requestedQhMode(input: {
  readonly createdBy: string;
  readonly creationSource: string;
  readonly text: string;
}): boolean | undefined {
  if (
    input.createdBy !== "user" ||
    (input.creationSource !== "web" && input.creationSource !== "mobile")
  )
    return undefined;
  const match =
    /^(?:请(?:帮我)?|帮我)?\s*(?:(?:在|仅在)?(?:当前|这个|本)(?:对话|会话)(?:中|里)?\s*)?(开启|关闭)\s*青凌模式(?:吧|。)?\s*(?:[！!。.]?\s*$|[。！!，,；;\n]\s*(?![？?]))/u.exec(
      input.text.trim(),
    );
  if (
    !match ||
    /^(?:吗|呢|会|是否|是指|是什么意思|[?？])/u.test(
      input.text.trim().slice(match[0].length).trim(),
    )
  )
    return undefined;
  return match[1] === "开启";
}

// Supply only the switch, never the contents of the user's private file.
// Repeating it in provider context survives a compacted or resumed transcript.
export function qhModeNote(mode: boolean | undefined) {
  if (mode === undefined) return "";
  return mode
    ? "<qh_mode>本对话的青凌模式已开启。沿用本机 AGENTS.md 中的同名偏好，若未载入可按现有读取权限查阅 ~/.codex/AGENTS.md 的该段。权限不变。</qh_mode>"
    : "<qh_mode>本对话的青凌模式已关闭。只停用 AGENTS.md 中同名段落的偏好，按正常模式回复。其他规则和权限均不变。</qh_mode>";
}
