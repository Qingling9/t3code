import { useGT } from "gt-react";
import { useState } from "react";
import { SearchIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

interface Change {
  readonly scope: string;
  readonly path: string;
  readonly status: string;
}
type Identical = readonly (readonly [string, string])[];
type Filter = "all" | "same" | "changed";
const PAGE_SIZE = 25;

async function readIndex() {
  return (await import("./qhIdenticalFiles")).identical;
}

export function QhFileSearch({
  areas,
  changes,
  expected,
  loadIndex = readIndex,
  liveIndex,
}: {
  readonly areas: Readonly<Record<string, string>>;
  readonly changes: readonly Change[];
  readonly expected: number;
  readonly loadIndex?: () => Promise<Identical>;
  readonly liveIndex?: Identical;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(liveIndex !== undefined);
  const [index, setIndex] = useState<readonly Change[] | "loading" | "error" | null>(
    () => liveIndex?.map(([scope, path]) => ({ scope, path, status: "same" })) ?? null,
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(liveIndex ? "changed" : "all");
  const [page, setPage] = useState(0);

  const load = async () => {
    setIndex("loading");
    try {
      const records = await loadIndex();
      if (records.length !== expected) {
        setIndex("error");
        return;
      }
      setIndex(records.map(([scope, path]) => ({ scope, path, status: "same" })));
    } catch {
      setIndex("error");
    }
  };
  const terms = query.trim().toLowerCase().replaceAll("\\", "/").split(/\s+/u).filter(Boolean);
  const match = (row: Change) => {
    const label = ((areas[row.scope] ?? row.scope) + " " + row.path).toLowerCase();
    return terms.every((term) => label.includes(term));
  };
  const ready = open && index !== "loading" && index !== "error" && index !== null;
  const changed = ready && filter !== "same" ? changes.filter(match) : [];
  const same = ready && filter !== "changed" ? index.filter(match) : [];
  const rows = [...changed, ...same];
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activePage = Math.min(page, pages - 1);
  const from = activePage * PAGE_SIZE;
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          if (!open && index === null) void load();
          setOpen(!open);
        }}
      >
        {open ? (
          <ChevronDownIcon className="size-3.5" />
        ) : (
          <ChevronRightIcon className="size-3.5" />
        )}
        {liveIndex ? gt`查找最新稳定版对照中的文件` : gt`查找文件 · 含与官方相同的文件`}
      </Button>
      {open && index === "loading" && (
        <p role="status" className="text-xs">{gt`正在读取本次构建的文件清单…`}</p>
      )}
      {open && index === "error" && (
        <div className="flex items-center gap-2 text-xs" role="alert">
          {gt`文件清单未能完整加载，仍可查看下方改动。`}
          <Button variant="outline" size="sm" onClick={() => void load()}>{gt`重试`}</Button>
        </div>
      )}
      {ready && (
        <div className="min-w-0 space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-center gap-2">
            <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <Input
              type="search"
              size="sm"
              nativeInput
              aria-label={gt`按功能或文件名查找`}
              placeholder={gt`输入功能、目录或文件名，如「共享」或 ChatView`}
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setPage(0);
              }}
            />
            {query && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setQuery("");
                  setPage(0);
                }}
              >{gt`清空`}</Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(["all", "changed", "same"] as const).map((key) => (
              <Button
                key={key}
                size="sm"
                variant={filter === key ? "secondary" : "ghost"}
                aria-pressed={filter === key}
                onClick={() => {
                  setFilter(key);
                  setPage(0);
                }}
              >
                {key === "all"
                  ? gt`全部`
                  : key === "changed"
                    ? liveIndex
                      ? gt`仅差异`
                      : gt`仅改动`
                    : gt`仅相同`}
              </Button>
            ))}
            <span
              className="ml-auto text-xs text-muted-foreground"
              role="status"
            >{gt`匹配 ${{ count: total.toLocaleString() }} 个文件`}</span>
          </div>
          {total === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">{gt`没有匹配项。请调整关键词或筛选范围。`}</p>
          ) : (
            <ul
              key={activePage + "-" + query + "-" + filter}
              className="max-h-64 divide-y divide-border overflow-auto"
            >
              {rows.slice(from, from + PAGE_SIZE).map((row) => (
                <li key={row.path} className="flex items-start gap-2 py-2 text-xs">
                  <span
                    className={
                      row.status === "same"
                        ? "shrink-0 text-muted-foreground"
                        : "shrink-0 font-medium text-primary"
                    }
                  >
                    {row.status === "same"
                      ? gt`相同`
                      : row.status === "added"
                        ? liveIndex
                          ? gt`仅 QH 有`
                          : gt`新增`
                        : row.status === "deleted"
                          ? liveIndex
                            ? gt`仅官方有`
                            : gt`移除`
                          : liveIndex
                            ? gt`两边不同`
                            : gt`修改`}
                  </span>
                  <div className="min-w-0">
                    <code className="select-text break-all">{row.path}</code>
                    <div className="mt-0.5 text-muted-foreground">{areas[row.scope]}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Button
                size="sm"
                variant="outline"
                disabled={activePage === 0}
                onClick={() => setPage(activePage - 1)}
              >{gt`上一页`}</Button>
              <span className="tabular-nums">
                {activePage + 1} / {pages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={activePage >= pages - 1}
                onClick={() => setPage(activePage + 1)}
              >{gt`下一页`}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
