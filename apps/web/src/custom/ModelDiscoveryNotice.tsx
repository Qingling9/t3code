import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { BellDotIcon } from "lucide-react";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button";
import { useEnvironmentProvidersIgnoringCheckedAt, useEnvironments } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useEnvironmentsWithScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import {
  availableModels,
  nextCheckDelay,
  observeModels,
  reconcileDiscoveries,
  type DiscoveryState,
} from "./modelDiscovery";

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      known: Schema.Array(Schema.String),
      pending: Schema.Array(Schema.String),
      largePending: Schema.optionalKey(Schema.Array(Schema.String)),
      accounts: Schema.Array(Schema.String),
      checkedAt: Schema.Number,
    }),
  ),
);
const changed = "qh-model-discovery";
const memory = new Map<string, string>();
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changed, listener);
  };
}
function snapshot(key: string) {
  try {
    return memory.get(key) ?? window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}
function read(raw: string | null): DiscoveryState {
  const result = decode(raw);
  return result._tag === "Some"
    ? result.value
    : { accounts: [], known: [], pending: [], checkedAt: 0 };
}
function update(key: string, apply: (state: DiscoveryState) => DiscoveryState) {
  const state = read(snapshot(key));
  const next = apply(state);
  if (next === state) return;
  const serialized = JSON.stringify(next);
  try {
    window.localStorage.setItem(key, serialized);
    memory.delete(key);
  } catch {
    memory.set(key, serialized);
  }
  window.dispatchEvent(new Event(changed));
}

export function useModelDiscoveries(environmentId: EnvironmentId, settings: ServerSettings) {
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId);
  const key = `qh.model-discovery.v1.${environmentId}`;
  const raw = useSyncExternalStore(
    subscribe,
    () => snapshot(key),
    () => null,
  );
  const state = read(raw);
  const models = availableModels(providers ?? [], settings);
  const taskControls = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.qhTaskControls === true,
  );
  const pending = new Set(state.pending);
  const largePending = new Set(taskControls ? (state.largePending ?? state.pending) : []);
  const unread = models.filter((model) => pending.has(model.key) || largePending.has(model.key));
  return {
    key,
    models,
    unread,
    checkedAt: state.checkedAt,
    taskControls,
    pending,
    largePending,
    ignore: (id: string, large: boolean) =>
      update(key, (current) => ({
        ...current,
        pending: large ? current.pending : current.pending.filter((item) => item !== id),
        ...(taskControls
          ? {
              largePending: (current.largePending ?? current.pending).filter(
                (item) => !large || item !== id,
              ),
            }
          : {}),
      })),
  };
}

function EnvironmentNotice({
  environmentId,
  settings,
  canRefresh,
  label,
}: {
  environmentId: EnvironmentId;
  settings: ServerSettings;
  canRefresh: boolean;
  label: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const { key, models, unread, checkedAt, taskControls } = useModelDiscoveries(
    environmentId,
    settings,
  );
  const hours = settings.modelRouting?.checkHours ?? 10;
  const routing = settings.modelRouting;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Record successful catalogs locally, never in agent settings or on the wire.
  useEffect(() => {
    if (!models.length) return;
    update(key, (current) => {
      const next = reconcileDiscoveries(
        observeModels(current, models, taskControls),
        routing,
        taskControls,
      );
      return next.checkedAt ? next : { ...next, checkedAt: Date.now() };
    });
  }, [key, models, routing, taskControls]);
  const check = useEffectEvent(() => {
    if (!canRefresh || !hours) return;
    const now = Date.now();
    if (nextCheckDelay(read(snapshot(key)).checkedAt, hours, now) !== 0) return;
    update(key, (current) => ({ ...current, checkedAt: now }));
    void refresh({ environmentId, input: { refreshModels: true, fresh: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Recheck when a sleeping client wakes, and release the timer on disconnect.
  useEffect(() => {
    if (!canRefresh || !checkedAt) return;
    const delay = nextCheckDelay(checkedAt, hours, Date.now());
    if (delay === null) return;
    const timeout = window.setTimeout(() => check(), delay);
    const onFocus = () => check();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("focus", onFocus);
    };
  }, [canRefresh, checkedAt, hours]);
  if (!unread.length) return null;
  return (
    <Button
      variant="outline"
      size={taskControls ? "multiline" : "sm"}
      className={taskControls ? "min-w-0 justify-start" : undefined}
      title={[label, ...unread.map((m) => m.name)].join(" · ")}
      onClick={() =>
        void navigate({
          to: "/settings/threads",
          search: { machine: environmentId, project: undefined, checkout: undefined },
          hash: "model-routing",
        })
      }
    >
      <BellDotIcon className="size-3.5 text-primary" />
      {taskControls ? (
        <span className="min-w-0 py-1 text-left text-xs leading-snug whitespace-normal">
          {gt`New models · Review general and large-task preferences`}
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {label} · {unread[0]?.name}
          </span>
        </span>
      ) : (
        <span className="truncate">
          {gt`New models (${{ count: unread.length }})`} · {unread[0]?.name}
        </span>
      )}
    </Button>
  );
}

export function ModelDiscoveryNotice() {
  const { environments } = useEnvironments();
  const allowed = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  return environments.map(({ environmentId, serverConfig, connection, label }) =>
    connection.phase === "connected" &&
    serverConfig?.environment.capabilities.modelRouting &&
    serverConfig.settings.modelRouting?.enabled &&
    serverConfig.settings.modelRouting.checkHours !== 0 ? (
      <EnvironmentNotice
        key={environmentId}
        environmentId={environmentId}
        label={label}
        settings={serverConfig.settings}
        canRefresh={allowed.has(environmentId)}
      />
    ) : null,
  );
}
