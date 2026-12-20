import { useGT } from "gt-react";

export function QhDiffSummary({
  same,
  different,
}: {
  readonly same: number;
  readonly different: number;
}) {
  const gt = useGT();
  const total = same + different;
  if (!total) return <p className="text-xs">{gt`没有可比较的文件。`}</p>;
  const retained = Math.round((same / total) * 10000);
  const rate = (value: number) => (value / 100).toFixed(2) + "%";
  return (
    <div className="space-y-2 tabular-nums">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-lg font-semibold">{gt`与官方相同 ${{ ratio: rate(retained) }}`}</span>
        <span className="font-medium">{gt`有差异 ${{ ratio: rate(10000 - retained) }}`}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-warning" aria-hidden="true">
        <span className="h-full bg-success" style={{ width: rate(retained) }} />
      </div>
    </div>
  );
}
