import { useGT, msg, useMessages } from "gt-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { compareSemverVersions } from "@t3tools/shared/semver";
import type { DesktopUpdateCheckResult, DesktopUpdateState } from "@t3tools/contracts/ipc";
import type { UpdateEverythingMachine } from "../components/sidebar/updateEverything.logic";
import { useCloudLinkState } from "../cloud/cloudLinkState";
import { APP_VERSION } from "../branding";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { useUpdateMachines } from "../components/sidebar/useUpdateEverything";
import { useServerUpdate } from "../components/ServerUpdateAction";
import { downloadLocalUpdate, installLocalUpdate } from "../components/sidebar/SidebarUpdatePill";
import { ensureLocalApi } from "../localApi";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { isQhVersion as isQh } from "@t3tools/shared/cliRelease";
import { qhTargets } from "./qhAlignment";
import { refreshOfficialRelease, useOfficialRelease } from "./QhOfficialNotice";
import { qhProductVersion } from "./qhVersion";
import { QhVersionLabel } from "./CustomBuildStamp";
import { QhDiffSummary } from "./QhDiffSummary";
import { QhFileSearch } from "./QhFileSearch";
import { QhLatestComparison } from "./QhLatestComparison";

const manifest = import.meta.env.QH_MANIFEST;
const labels: Record<string, string> = {
  added: msg("新增"),
  modified: msg("修改"),
  deleted: msg("移除"),
};
const areas = {
  mobile: msg("官方移动端源码"),
  sharing: msg("共享与访问、配对、远程接续"),
  hierarchy: msg("项目对话与 Agent 层级"),
  usage: msg("额度、重置提醒与用量"),
  controls: msg("设备接续与模型快捷栏"),
  branding: msg("图标、名称与侧栏"),
  desktop: msg("桌面应用、版本检查与发布"),
  terminal: msg("终端"),
  source: msg("Git、代码审查与版本控制"),
  orchestration: msg("任务编排、存储与调度"),
  providers: msg("模型服务与 MCP"),
  other: msg("其余源文件、翻译、测试与文档"),
} as const;

const summaries: Partial<Record<keyof typeof areas, string>> = {
  sharing: msg(
    "沿用官方共享与访问。QH 与官方版分别授权，已配对的环境可以在同一窗口中使用。QH 会核对已有的 Tailscale 私网线路，供已连接设备自动发现。",
  ),
  hierarchy: msg(
    "树形图用箭头连接主对话与子任务，支持跨设备跳转。展开「当前对话演变」可回看最初、中间和最近的提问与答复。",
  ),
  usage: msg("侧栏显示剩余额度，重置提醒在倒计时右边。用量页可查看重置次数。"),
  controls: msg(
    "左上角新建或按 Ctrl+N 可开启无项目临时对话，优先使用最新可用 GPT、最低推理和快速模式。输入框可直接切换临时模式、模型和推理强度。保留跨机接续入口。",
  ),
  branding: msg(
    "侧栏折叠显示临时对话和自动创建的对话。右键项目可查看项目.md，右上角可以查看文件夹和工作副本。",
  ),
  desktop: msg(
    "QH 独立安装、保存数据和检查更新。Windows 全屏期间暂存通知，退出后补发仍有效的提醒。",
  ),
  orchestration: msg(
    "临时对话在官方手机端也有「【临时】」标记。空闲 24 小时后归档，再过 7 天仍未继续就由托管对话的 QH 删除。关机时间也计入。",
  ),
  other: msg("其余改动主要是翻译、类型定义和定制说明。"),
};

function Changes() {
  const gt = useGT();
  const m = useMessages();
  if (!manifest) return <p>{gt`无法读取构建时的对照，差异未知。`}</p>;
  const { base, upstream, revision, workingTree, unchanged, files } = manifest;
  const added = files.filter((file) => file.status === "added").length;
  const removed = files.filter((file) => file.status === "deleted").length;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">
        {gt`对照官方版本`} {base}
        {workingTree ? gt` · 开发快照` : ""}
      </p>
      <QhDiffSummary same={unchanged} different={files.length} />
      <p className="text-xs tabular-nums">
        {gt`${{ same: unchanged.toLocaleString() }} 个文件相同　${{ edited: files.length - added - removed }} 修改　${{ added }} 新增　${{ removed }} 移除`}
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {gt`按两边的文件名和内容统计，新增和移除也计入差异。这个比例无法衡量功能变化的大小。`}
      </p>
      <details className="border-t border-border pt-3">
        <summary className="cursor-pointer font-medium">{gt`对使用有什么影响`}</summary>
        <div className="mt-3 space-y-3">
          {manifest.sections.map(({ key, same }) => {
            const count = files.filter((file) => file.scope === key).length;
            if (!count && !same) return null;
            const summary = summaries[key];
            return (
              <div key={key} className="space-y-1">
                <p>
                  {m(areas[key])}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {count ? gt`${{ count }} 项改动` : gt`文件全部一致`}
                  </span>
                </p>
                {count > 0 && summary && (
                  <p className="text-xs leading-relaxed text-muted-foreground">{m(summary)}</p>
                )}
              </div>
            );
          })}
        </div>
      </details>
      <details className="border-t border-border pt-3">
        <summary className="cursor-pointer text-xs text-muted-foreground">{gt`技术详情与文件清单`}</summary>
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted-foreground">
            {gt`官方 ${{ upstream: upstream.slice(0, 8) }} · QH ${{ revision: revision.slice(0, 8) }}`}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt`同一路径只计一次，不含 .repos 外部参考库。打包配置、系统权限和网络也会影响实际使用。`}
          </p>
          <QhFileSearch
            changes={files}
            expected={unchanged}
            areas={Object.fromEntries(manifest.sections.map(({ key }) => [key, m(areas[key])]))}
          />
          {manifest.sections.map(({ key, same }) => {
            const group = files.filter((file) => file.scope === key);
            if (!group.length && !same) return null;
            const heading = (
              <>
                {m(areas[key])}
                <span className="ml-2 text-xs text-muted-foreground">
                  {gt`${{ count: same.toLocaleString() }} 个文件相同`}
                  {group.length ? gt` · ${{ count: group.length }} 项改动` : gt` · 全部一致`}
                </span>
              </>
            );
            if (!group.length) return <div key={key}>{heading}</div>;
            return (
              <details key={key} className="border-t border-border pt-3">
                <summary className="cursor-pointer">{heading}</summary>
                {group.map((file) => (
                  <div key={file.path} className="mt-2 flex gap-2 text-xs">
                    <span className="shrink-0 text-muted-foreground">
                      {m(labels[file.status] ?? msg("修改"))}
                    </span>
                    <code className="select-text break-all">{file.path}</code>
                  </div>
                ))}
              </details>
            );
          })}
        </div>
      </details>
    </div>
  );
}

function QhTunnelStatus({ machine }: { readonly machine: UpdateEverythingMachine }) {
  const gt = useGT();
  const state = useCloudLinkState(machine.environmentId);
  const link = state.data;
  if (!link || state.error || state.isPending) return null;
  const label =
    link.linkRevoked || !link.linked
      ? gt`未使用隧道`
      : link.managedTunnelActive === false
        ? link.publishAgentActivity
          ? gt`仅通知 · 不占隧道`
          : gt`未使用隧道`
        : link.managedTunnelActive !== true
          ? null
          : link.reachability?.status === "unreachable"
            ? gt`隧道暂不可达`
            : link.reachability?.status === "reachable"
              ? gt`隧道可用`
              : gt`已启用隧道`;
  return label && <span className="text-xs text-muted-foreground">{label}</span>;
}

export function QhSettings() {
  const machines = useUpdateMachines();
  const update = useDesktopUpdateState();
  const updateRemote = useServerUpdate();
  const bridge = window.desktopBridge;
  return (
    <QhSettingsView
      machines={machines}
      update={update}
      updateRemote={updateRemote}
      desktop={
        bridge
          ? {
              check: () => bridge.checkForUpdate(),
              confirm: (question) => ensureLocalApi().dialogs.confirm(question),
              download: () => downloadLocalUpdate(bridge, { notifyDownloaded: false }),
              install: (target) => installLocalUpdate(bridge, target),
            }
          : undefined
      }
    />
  );
}

interface QhSettingsViewProps {
  readonly machines: readonly UpdateEverythingMachine[];
  readonly update: DesktopUpdateState | null;
  readonly updateRemote: ReturnType<typeof useServerUpdate>;
  readonly desktop:
    | {
        check(): Promise<DesktopUpdateCheckResult>;
        confirm(question: string): Promise<boolean>;
        download(): Promise<string | null>;
        install(target: string): Promise<boolean>;
      }
    | undefined;
}

export function QhSettingsView({ machines, update, updateRemote, desktop }: QhSettingsViewProps) {
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const release = useOfficialRelease();
  const official = release.tag;
  const [checkingOfficial, setCheckingOfficial] = useState(false);
  const current = update?.currentVersion ?? APP_VERSION;
  const offered = update?.downloadedVersion ?? update?.availableVersion;
  const target =
    offered && isQh(offered) && compareSemverVersions(offered, current) > 0 ? offered : current;
  const ready =
    update?.status === "up-to-date" ||
    update?.status === "available" ||
    update?.status === "downloaded";
  const targets = qhTargets(machines, target);
  const local = current !== target;
  const canAlign =
    desktop && ready && update.enabled && isQh(current) && (local || targets.length > 0);
  const pending = busy || update?.status === "checking" || update?.status === "downloading";
  const run = async (align: boolean) => {
    if (!desktop || pending) return;
    setBusy(true);
    setMessage("");
    try {
      if (!align) {
        setCheckingOfficial(true);
        void refreshOfficialRelease().finally(() => setCheckingOfficial(false));
        const result = await desktop.check();
        if (!result.checked) setMessage(result.state.message ?? gt`当前构建无法检查更新`);
        return;
      }
      if (!canAlign) return;
      const names = [...targets.map((t) => t.serverLabel), ...(local ? [gt`本机`] : [])];
      if (
        !(await desktop.confirm(
          gt`将 ` +
            names.join("、") +
            gt` 更新到 ` +
            target +
            gt` 并重启。请先保存工作，正在运行的任务可能中断。`,
        ))
      )
        return;
      if (local && update.downloadedVersion !== target) {
        const version = await desktop.download();
        if (version !== target) {
          setMessage(gt`未能下载所选版本，请重新检查。`);
          return;
        }
      }
      const errors: string[] = [];
      for (const machine of targets) {
        setMessage(gt`正在更新 ` + machine.serverLabel);
        const result = await updateRemote(machine, { quiet: true });
        if (result.status !== "updated")
          errors.push(
            machine.serverLabel +
              " · " +
              (result.status === "failed" ? result.message : gt`已跳过`),
          );
      }
      if (errors.length) {
        setMessage(errors.join("；") + gt`。本机暂不重启。`);
        return;
      }
      setMessage(gt`更新请求已完成，请以重连后设备报告的版本为准。`);
      if (local && !(await desktop.install(target))) setMessage(gt`本机未安装，请重新检查更新。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : gt`更新失败，请重试。`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsPageContainer>
      <SettingsSection id="qh-alignment" title={gt`QH · 版本与更新`} variant="plain">
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="select-text font-medium">
                <QhVersionLabel version={current} />
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {update?.checkedAt
                  ? gt`上次检查 ` + new Date(update.checkedAt).toLocaleString()
                  : gt`尚未检查`}
                {ready ? gt` · 目标 ` + qhProductVersion(target) : ""}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={pending || !desktop || update?.status === "disabled"}
                onClick={() => void run(false)}
              >
                {update?.status === "checking" ? gt`检查中…` : gt`检查更新`}
              </Button>
              <Button size="sm" disabled={pending || !canAlign} onClick={() => void run(true)}>
                {update?.status === "downloading"
                  ? gt`下载中 ` + Math.floor(update.downloadPercent ?? 0) + "%"
                  : gt`一键对齐`}
              </Button>
            </div>
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {message ||
              (!desktop
                ? gt`请在 QH 桌面端执行更新。`
                : update?.message ||
                  (ready && !local
                    ? gt`本机已是最新版本。`
                    : gt`仅更新可管理的在线 QH 桌面端，官方 T3 保持独立。`))}
          </p>
          {machines.map((machine) => {
            const version = machine.serverConfig?.environment.serverVersion ?? "";
            const status = machine.turnedOff
              ? gt`已关闭`
              : !machine.connected
                ? gt`离线`
                : !version
                  ? gt`版本未知`
                  : /-custom\./.test(version)
                    ? gt`旧版 · 需独立安装`
                    : !isQh(version)
                      ? "v" + version === manifest?.base
                        ? gt`与官方基线同版 · 独立更新`
                        : gt`独立版本 · 不参与`
                      : !ready
                        ? gt`待检查`
                        : version === target
                          ? gt`已对齐`
                          : compareSemverVersions(version, target) > 0
                            ? gt`更高版本 · 不降级`
                            : machine.hostedByThisApp ||
                                targets.some((t) => t.environmentId === machine.environmentId)
                              ? gt`可更新`
                              : gt`需在该机检查`;
            return (
              <div
                className="flex flex-wrap items-center gap-2 border-t border-border pt-3"
                key={machine.environmentId}
              >
                <span className="min-w-0 flex-1 break-all">
                  {machine.label}
                  {machine.hostedByThisApp ? gt` · 本机` : ""}
                </span>
                {machine.connected && !machine.turnedOff && <QhTunnelStatus machine={machine} />}
                <code className="select-text text-xs">
                  {machine.connected ? qhProductVersion(version) : ""}
                </code>
                <span className="text-xs text-muted-foreground">{status}</span>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="text-muted-foreground">
              {gt`T3 Connect`} ·{" "}
              {import.meta.env.QH_CONNECT_CONFIGURED
                ? gt`隧道状态由各环境报告，当前线路请在「环境」查看。`
                : gt`构建缺少连接配置`}
            </span>
            <Link to="/settings/access" className="underline">
              {gt`共享与访问`}
            </Link>
            <Link to="/settings/connections" className="underline">
              {gt`查看环境`}
            </Link>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection title={gt`与官方 T3 的差异`} variant="plain">
        {desktop && update?.enabled && isQh(current) && (
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">{gt`官方新版提醒`}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {gt`青凌运行时每 6 小时检查一次 T3 官方稳定版，仅提醒，不自动安装。`}
              </p>
            </div>
            <Switch
              size="sm"
              aria-label={gt`官方新版提醒`}
              checked={release.enabled}
              onCheckedChange={release.setEnabled}
            />
          </div>
        )}
        <div
          role="status"
          className="mb-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs leading-relaxed"
        >
          {checkingOfficial
            ? gt`正在查询官方稳定版…`
            : release.failedAt
              ? gt`暂时无法查询官方稳定版。下方仍按本次构建的基线对比。`
              : !official
                ? gt`点击上方「检查更新」可同时查询官方最新稳定版。`
                : official === manifest?.base
                  ? gt`官方最新稳定版 ` + official + gt` · 与本次对照基线一致`
                  : gt`官方最新稳定版 ` +
                    official +
                    gt` · 与本次基线不同，下方统计不含后续官方改动。`}
          {official && release.checkedAt > 0 && (
            <p className="text-muted-foreground">
              {release.failedAt
                ? gt`上次查到 ${{ official }} · ${{ time: new Date(release.checkedAt).toLocaleString() }}`
                : gt`上次检查 ` + new Date(release.checkedAt).toLocaleString()}
            </p>
          )}
          {official && manifest && compareSemverVersions(official, manifest.base) > 0 && (
            <p className="mt-1 select-text font-medium">
              {gt`可以告诉 Codex：“请把青凌适配到官方 ${{ official }}，保留定制并验证五端互联。”`}
            </p>
          )}
        </div>
        {manifest &&
          !manifest.workingTree &&
          official?.startsWith("v") &&
          official !== manifest.base && (
            <QhLatestComparison
              key={official}
              tag={official}
              expected={
                manifest.unchanged + manifest.files.filter((f) => f.status !== "deleted").length
              }
              areas={Object.fromEntries(manifest.sections.map(({ key }) => [key, m(areas[key])]))}
            />
          )}
        <Changes />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
