import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { QhDiffSummary } from "./QhDiffSummary";
import { QhFileSearch } from "./QhFileSearch";

type Compare = typeof import("./qhOfficialTree").compareOfficialTree;
const load: Compare = async (tag, expected) =>
  (await import("./qhOfficialTree")).compareOfficialTree(tag, expected);

export function QhLatestComparison({
  tag,
  expected,
  areas,
  compare = load,
}: {
  readonly tag: string;
  readonly expected: number;
  readonly areas: Readonly<Record<string, string>>;
  readonly compare?: Compare;
}) {
  const gt = useGT();
  const [result, setResult] = useState<Awaited<ReturnType<Compare>> | "loading" | "error" | null>(
    null,
  );
  const [open, setOpen] = useState(false);
  const snapshot = result && typeof result === "object" && result.tag === tag ? result : null;
  const run = async () => {
    if (snapshot) {
      setOpen(!open);
      return;
    }
    if (result === "loading") return;
    setResult("loading");
    try {
      const next = await compare(tag, expected);
      if (next.tag !== tag) throw new Error("Unexpected comparison version");
      setResult(next);
      setOpen(true);
    } catch {
      setResult("error");
    }
  };
  const onlyQh = snapshot?.changes.filter((f) => f.status === "added").length ?? 0;
  const onlyOfficial = snapshot?.changes.filter((f) => f.status === "deleted").length ?? 0;
  return (
    <div className="mb-3 space-y-2 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={result === "loading"}
        aria-expanded={open && Boolean(snapshot)}
        onClick={() => void run()}
      >
        {result === "loading"
          ? gt`正在对照官方文件…`
          : result === "error"
            ? gt`重新对照最新稳定版`
            : open && snapshot
              ? gt`收起最新稳定版对照`
              : gt`与最新稳定版对照`}
      </Button>
      {result === "error" && (
        <p
          className="text-xs text-muted-foreground"
          role="alert"
        >{gt`未取得完整的官方文件清单，请稍后重试。下方仍为构建时的对照结果。`}</p>
      )}
      {open && snapshot && (
        <div className="space-y-2 rounded-lg border border-primary/30 p-3">
          <p className="font-medium">
            {gt`当前 QH 与官方稳定版`} {tag}
          </p>
          <QhDiffSummary same={snapshot.identical.length} different={snapshot.changes.length} />
          <p className="text-xs tabular-nums" role="status">
            {gt`${{ count: snapshot.identical.length.toLocaleString() }} 相同　${{ both: snapshot.changes.length - onlyQh - onlyOfficial }} 两边不同　${{ local: onlyQh }} 仅 QH 有　${{ upstream: onlyOfficial }} 仅官方有`}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt`这里也包含官方后续变动，无法仅凭差异判断是谁改的。要查青凌本身做了哪些修改，请看下方构建基线。`}
          </p>
          <QhFileSearch
            areas={areas}
            changes={snapshot.changes}
            expected={snapshot.identical.length}
            liveIndex={snapshot.identical}
          />
        </div>
      )}
    </div>
  );
}
