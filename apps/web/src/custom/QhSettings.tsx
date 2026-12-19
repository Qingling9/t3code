import { useGT, msg, useMessages } from "gt-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { compareSemverVersions } from "@t3tools/shared/semver";
import { APP_VERSION } from "../branding";
import { Button } from "../components/ui/button";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { useUpdateMachines } from "../components/sidebar/useUpdateEverything";
import { useServerUpdate } from "../components/ServerUpdateAction";
import { downloadLocalUpdate, installLocalUpdate } from "../components/sidebar/SidebarUpdatePill";
import { ensureLocalApi } from "../localApi";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { isQh, qhTargets } from "./qhAlignment";

const manifest = import.meta.env.QH_MANIFEST;
const labels: Record<string, string> = {
  added: msg("新增"),
  modified: msg("修改"),
  deleted: msg("移除"),
};
const areas = [
  [
    msg("共享与访问、配对、远程接续"),
    /\/(ConnectionsSettings|AuthorizedClientsSettings|LinkedEnvironmentsSettings|EnvironmentsMap|ConnectDeviceApproval)|\/(peer|guest|relay|auth)\//,
  ],
  [
    msg("版本检查、独立安装与发布"),
    /[Uu]pdate|[Rr]elease|[Dd]esktop|qhManifest|[Qq]h(Settings|Alignment)|settingsSearch|SettingsSidebar|SettingsScope|settings\.qh|versionSkew|routeTree|vite\.config/,
  ],
  [msg("项目对话与 Agent 层级"), /Hierarchy|ChatView/],
  [msg("额度、重置提醒与用量"), /[Qq]uota|[Uu]sage|\/http\.ts|\/server\.ts/],
  [msg("设备接续与模型快捷栏"), /DeviceCustomization|BranchToolbar|QuickModel|ChatComposer/],
  [
    msg("图标、名称与侧栏"),
    /assets\/|public\/|branding|Logo|SidebarChrome|icon|index\.html|BuildStamp/,
  ],
  [msg("其余改动"), /.*/],
] as const;

function Changes() {
  const gt = useGT();
  const m = useMessages();
  if (!manifest) return <p>{gt`无法读取构建时的 Git 对比，差异未知。`}</p>;
  const { base, upstream, revision, workingTree, unchanged, files } = manifest;
  const added = files.filter((file) => file.status === "added").length;
  const removed = files.filter((file) => file.status === "deleted").length;
  return (
    <div className="space-y-3 text-sm">
      <p>
        {gt`官方`} {base} · {upstream.slice(0, 8)}　/　QH {revision.slice(0, 8)}
        {workingTree ? gt` · 开发快照` : ""}
      </p>
      <p className="font-medium tabular-nums">
        {gt`${{ same: unchanged.toLocaleString() }} 个文件相同　${{ edited: files.length - added - removed }} 修改　${{ added }} 新增　${{ removed }} 移除`}
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {gt`按本次构建与指定官方版本的 Git 文件差异统计。每个文件只列一次。相同文件仍可能受打包配置、权限和运行环境影响。`}
      </p>
      {areas.map(([label, pattern], index) => {
        const group = files.filter(
          (file) =>
            areas.findIndex(([, re]) => re.test(file.path)) === index && pattern.test(file.path),
        );
        return (
          <details key={pattern.source} className="border-t border-border pt-3">
            <summary className="cursor-pointer">
              {m(label)}
              <span className="ml-2 text-xs text-muted-foreground">
                {group.length ? group.length + gt` 项` : gt`所列路径无直接修改`}
              </span>
            </summary>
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
  );
}

export function QhSettings() {
  const gt = useGT();
  const machines = useUpdateMachines();
  const update = useDesktopUpdateState();
  const updateRemote = useServerUpdate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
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
  const canAlign = ready && update.enabled && isQh(current) && (local || targets.length > 0);
  const pending = busy || update?.status === "checking" || update?.status === "downloading";
  const run = async (align: boolean) => {
    const bridge = window.desktopBridge;
    if (!bridge || pending) return;
    setBusy(true);
    setMessage("");
    try {
      if (!align) {
        const result = await bridge.checkForUpdate();
        if (!result.checked) setMessage(result.state.message ?? gt`当前构建无法检查更新`);
        return;
      }
      if (!canAlign) return;
      const names = [...targets.map((t) => t.serverLabel), ...(local ? [gt`本机`] : [])];
      if (
        !(await ensureLocalApi().dialogs.confirm(
          gt`将 ` +
            names.join("、") +
            gt` 更新到 ` +
            target +
            gt` 并重启。请先保存工作，正在运行的任务可能中断。`,
        ))
      )
        return;
      if (local && update.downloadedVersion !== target) {
        const version = await downloadLocalUpdate(bridge, { notifyDownloaded: false });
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
      if (local && !(await installLocalUpdate(bridge, target)))
        setMessage(gt`本机未安装，请重新检查更新。`);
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
                {gt`青凌harness`}　{current}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {update?.checkedAt
                  ? gt`上次检查 ` + new Date(update.checkedAt).toLocaleString()
                  : gt`尚未检查`}
                {ready ? gt` · 目标 ` + target : ""}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={pending || !window.desktopBridge || update?.status === "disabled"}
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
              (!window.desktopBridge
                ? gt`请在 QH 桌面端执行更新。`
                : update?.message ||
                  (ready && !local
                    ? gt`本机已是最新版本。`
                    : gt`仅更新可管理的在线 QH 桌面端，官方 T3 保持独立。`))}
          </p>
          {machines.map((machine) => {
            const version = machine.serverConfig?.environment.serverVersion ?? "";
            const status = !machine.connected
              ? gt`离线`
              : !version
                ? gt`版本未知`
                : /-custom\./.test(version)
                  ? gt`旧版 · 需独立安装`
                  : !isQh(version)
                    ? gt`独立版本 · 不参与`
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
                <code className="select-text text-xs">{machine.connected ? version : ""}</code>
                <span className="text-xs text-muted-foreground">{status}</span>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="text-muted-foreground">
              {gt`T3 Connect`} ·{" "}
              {import.meta.env.QH_CONNECT_CONFIGURED ? gt`已包含连接配置` : gt`构建缺少连接配置`}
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
        <Changes />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
