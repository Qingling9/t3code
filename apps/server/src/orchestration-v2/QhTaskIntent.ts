import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- derive the same short, opaque receipt key synchronously in the message and tool paths.
import * as NodeCrypto from "node:crypto";

type Modes = {
  readonly qhLargeTask?: boolean;
  readonly qhMultiReview?: boolean;
};

interface UserText {
  readonly text: string;
  readonly createdBy: string;
  readonly creationSource: string;
}

const direct = (input: UserText) =>
  input.createdBy === "user" &&
  (input.creationSource === "web" || input.creationSource === "mobile");

// Only an explicit switch command changes future turns. A request, even a tagged one, is one shot.
export function requestedTaskSwitch(input: UserText): Modes | undefined {
  if (!direct(input)) return;
  const match =
    /^(?:请(?:帮我)?|帮我)?\s*((?:在|仅在)?(?:当前|这个|本)(?:对话|会话)(?:中|里)?)?\s*(开启|打开|关闭|关掉)\s*(大型任务|多模型核验)\s*(开关|模式)?(?:吧)?[！!。.]?$/u.exec(
      input.text.trim(),
    );
  if (!match || (!match[1] && !match[4])) return;
  const on = match[2] === "开启" || match[2] === "打开";
  return match[3] === "大型任务" ? { qhLargeTask: on } : { qhMultiReview: on };
}

const leading =
  /^(?:(?:请(?:你|帮我)?|帮我|麻烦(?:你)?|我想(?:要)?|我需要|我要|我希望(?:你)?|本次|这次|本轮|这轮|再|也|另外|以及|然后|顺便|先|最后|直接|启动一个|启动|开启一个|开个|开展一次|采取|顺带|再做一次|来做|做一次|做个|进行一次|进行|使用|启用|开启|来一次|来个|按|用|让|叫|找|请|做|以)\s*)+/u;
const notAnOrder =
  /^(?:的|吗|呢|么|是|怎么|如何|有啥|有何|有没有|能否|能不能|可以吗|可不可以|什么意思|什么|指什么|为何|为什么|为啥|会不会|开关|功能|按钮|是什么|指的是|怎么开|一般|和普通|这个词|这个选项|这几个字|示例|举例|例子|在哪|是否|好不好|不需要|不用|别|不要|[?？])/u;
const noJoint =
  /(?:不要|不用|无需|不必|不需要|不做|关闭|别|跳过|禁用|不要再|不想)(?:再|开|用|走|启动|做|让|调用|打开|启用|进行|使用|开启|执行)*(?:【?大型任务】?(?:和|跟|与|或|及|、|以及|和它的)(?:多模型|neon|核验)|(?:多模型(?:核验|参考|复核)?|neon(?:检查|核验)?)(?:和|跟|与|或|及|、|以及)【?大型任务)/iu;
const noLarge =
  /(?:不(?:要|用|必|需要|再|做|开|启用|使用)|禁止|别|取消|关闭|关掉|跳过|无需|停用|禁用|不开启|不使用|勿|不想)(?:再|开|做|按|用|走|启动|调用|使用|启用|开启|打开|执行|进行|本次|这次|任何|跑)*[【[]?(?:大型任务|\$?large-task)/iu;
const noReview =
  /(?:不(?:要|用|必|需要|再|做|开|启用|使用)|禁止|别|取消|关闭|关掉|跳过|无需|停用|禁用|不开启|不使用|勿|不想)(?:再|开|做|让|请|找|用|走|启动|调用|使用|启用|开启|打开|执行|进行|本次|这次|任何|跑)*[【[]?(?:多模型|neon|核验|交叉验证)/iu;

function requests(text: string, kind: "large" | "review") {
  const re =
    kind === "large"
      ? /^(?:【大型任务】|\[大型任务\]|大型任务(?:模式)?|\$large-task\b)/iu
      : /^(?:【多模型(?:参考|核验|复核)】|多模型(?:参考|核验|复核)|(?:用)?neon\s*(?:帮我|来|做个|做一次|做|独立|再)?\s*(?:检查|核验|复核|审核|审查|看看|给(?:个|出)?(?:独立)?(?:参考|意见)))/iu;
  return text.split(/[。！!；;\n，,]/u).some((part) => {
    const clause = part.trim();
    const rest = clause.replace(leading, "");
    const match = re.exec(rest);
    if (!match)
      return (
        kind === "large" &&
        /【大型任务】$/u.test(clause) &&
        !/(?:比如|举例|例如|示例|包含|叫做|显示|写出|写成|写上|写(?:一个)?标签|打上|加个|标签|讨论|解释|假如|如果|添加|加上|说|字样|包括|引用|提到|[“"'「])/u.test(
          clause,
        )
      );
    const tail = rest
      .slice(match[0].length)
      .trim()
      .replace(/^(?:一下|一次|一遍|下|吧|来|的方式)\s*/u, "");
    if (
      notAnOrder.test(tail) ||
      /(?:什么意思|是什么意思|怎么用|什么效果|这个词|这个功能|[?？]$)/u.test(tail)
    )
      return false;
    return (
      !tail ||
      /^[：:、+跟和]/u.test(tail) ||
      match[0].startsWith("【") ||
      match[0].startsWith("$") ||
      clause !== rest ||
      /^(?:这|该|下|帮|把|当前|上述|上面|我|对|请|一下|一遍|再|方案|代码|结果)/u.test(tail)
    );
  });
}

// Derive these flags once, in the dispatch transaction, from unexpanded first-party user text.
// Queues, reconnects and compaction must not reinterpret old prose under today's switches.
export function qhTaskIntent(input: UserText, modes: Modes): Modes {
  if (!direct(input) || requestedTaskSwitch(input) || /^\s*\//u.test(input.text)) return {};
  if (
    !modes.qhLargeTask &&
    !modes.qhMultiReview &&
    !/(?:大型任务|\$large-task|多模型|neon)/iu.test(input.text)
  )
    return {};
  const text = input.text
    .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/gu, " ")
    .replace(/^\s*>.*$/gmu, " ")
    .replace(
      /(?:举例|示例|例子|例如|比如|引用|演示|下面这句话|不要触发)[ \t]*[：:][ \t]*\r?\n(?:[ \t]*[^\r\n]+(?:\r?\n|$))+/gu,
      "\n",
    )
    .replace(/`[^`\n]*`|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|'[^'\n]*'/gu, " ")
    .trim();
  if (!text && input.text.trim()) return {};
  const joined = text.replaceAll(/\s+/gu, "");
  if (noJoint.test(joined)) return {};
  const explanation =
    /(?:例子|示例|举例|比如|例如|假如|如果|引用|这句话|讨论|演示|提示词|说明书|别人说|他说|她说|想了解|我想问|如何使用|解释一下)(?=[^。！!；;\n]*(?:大型任务|\$large-task|多模型|neon))|(?:怎么触发|什么情况|如何触发|关于开关|是不是|是什么意思|是什么|什么意思|这个名称|词语|这些词|这个叫法|这个选项|指什么|如何用|哪个更|有什么区别|怎么用|会怎样|是做什么|有什么用|什么作用|[，,]\s*(?:是什么意思|为什么|怎么|如何|是不是|能否|别|不用|不要|无需|暂时不))/iu;
  const positive = text
    .split(/[。！!；;\n]/u)
    .filter((p) => !explanation.test(p))
    .join("\n")
    .replace(
      /(大型任务】?|多模型(?:参考|核验|复核)】?)\s*(?:和|及|、|\+|与)\s*(?=【?(?:大型任务|多模型|neon))/giu,
      "$1，",
    );
  const mentionsLarge = /大型任务|\$large-task/iu.test(joined);
  const mentionsReview = /多模型|neon(?:核验|复核|检查|审核|参考)/iu.test(joined);
  const large =
    !noLarge.test(joined) && ((modes.qhLargeTask && !mentionsLarge) || requests(positive, "large"));
  const review =
    !noReview.test(joined) &&
    ((modes.qhMultiReview && !mentionsReview) || requests(positive, "review"));
  return {
    ...(large ? { qhLargeTask: true } : {}),
    ...(review ? { qhMultiReview: true } : {}),
  };
}

export const qhReviewPrefix = "qh-neon-";
export function qhReviewKey(threadId: ThreadId, messageId: MessageId) {
  return (
    qhReviewPrefix +
    NodeCrypto.createHash("sha256")
      .update(JSON.stringify([threadId, messageId]))
      .digest("hex")
      .slice(0, 32)
  );
}
