import { describe, expect, it } from "vite-plus/test";

import { qhSuggestTitle } from "./qhTitleTopic";

describe("QH title hints", () => {
  it("stays quiet about one aside, a continuation or an agent's short acknowledgement", () => {
    expect(qhSuggestTitle("五月摄影", ["请帮我规划旅行", "核对周末火车票"])).toBeNull();
    expect(qhSuggestTitle("五月摄影", ["拍花", "夜间摄影", "夜间摄影构图练习"])).toBeNull();
    expect(qhSuggestTitle("五月摄影", ["拍花", "夜里练习", "继续"])).toBeNull();
  });
  it("offers a local title only for a clear switch or a repeated topic", () => {
    expect(qhSuggestTitle("五月摄影", ["换个话题，安排周末读书会。"])).toBe("安排周末读书会");
    expect(qhSuggestTitle("五月摄影", ["拍花", "安排周末读书会", "周末读书会的分组"])).toBe(
      "周末读书会的分组",
    );
    expect(qhSuggestTitle("Winter photos", ["Switch to summer holiday plans"])).toBe(
      "summer holiday plans",
    );
  });
  it("does not turn possible secrets, paths, code snippets or URLs into a suggestion", () => {
    for (const sample of [
      "我的密码是abc",
      "账号验证码483902",
      "C:\\用户\\文档",
      "https://example.test",
      "look at `foo`",
      "my API key is abc",
    ]) {
      expect(qhSuggestTitle("五月摄影", ["换个话题，" + sample])).toBeNull();
    }
  });
});
