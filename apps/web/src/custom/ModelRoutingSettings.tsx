import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MODEL_ROUTING_LIMIT,
  MODEL_ROUTING_RULES_LIMIT,
  MODEL_ROUTING_TIERS,
  type ModelRouting,
  type ModelRoutingCandidate,
} from "@t3tools/contracts/model";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { routingEffort, routingModel } from "@t3tools/shared/modelRouting";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsRow,
  useSettingsControlLock,
} from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { useModelDiscoveries } from "./ModelDiscoveryNotice";
import { isProviderInstancePickerReady } from "../providerInstances";

type PickerProps = Pick<
  ComponentProps<typeof ProviderModelPicker>,
  "environmentId" | "instanceEntries" | "modelOptionsByInstance" | "getModelDisabledReason"
> & { selection: ModelSelection | null };

export function ModelRoutingSettings(props: PickerProps) {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const routing = useScopedSettings((s) => s.modelRouting);
  const update = useUpdateScopedSettings();
  const { connectedEnvironments } = useSettingsScope();
  const { writable } = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ["modelRouting"],
  });
  const single = connectedEnvironments.length === 1;
  const taskControls = connectedEnvironments[0]?.serverConfig?.qhTaskControls === true;
  const save = (patch: ModelRouting) => update({ modelRouting: patch });
  const labels = { light: gt`Light tasks`, standard: gt`Standard tasks`, heavy: gt`Complex tasks` };
  return (
    <SettingsRow
      serverScoped
      settingKeys={["modelRouting"]}
      {...searchable("model-routing")}
      description={
        single
          ? gt`When an agent starts a thread or delegates work, it picks a model and reasoning effort for the task. Your explicit choices take priority.`
          : gt`Select one environment to set model priorities for its accounts.`
      }
      control={
        single ? (
          <Switch
            aria-label={gt`Model routing`}
            checked={routing?.enabled ?? false}
            onCheckedChange={(enabled) => save({ enabled })}
          />
        ) : null
      }
    >
      {single && !routing?.enabled && taskControls ? (
        <div className="mt-3 rounded-lg border border-border/70 px-3 text-xs" inert={!writable}>
          <PriorityList
            {...props}
            label={gt`Large-task preference`}
            largeTask
            items={routing?.largeTask ?? []}
            onChange={(largeTask) => save({ largeTask })}
          />
        </div>
      ) : null}
      {single && routing?.enabled ? (
        <div className="mt-3 space-y-4 text-xs" inert={!writable}>
          <p className="text-muted-foreground">{gt`Leave the list empty to keep the current model. The agent chooses reasoning effort for each task unless you set it here.`}</p>
          {props.environmentId && routing.checkHours !== 0 ? (
            <Discoveries environmentId={props.environmentId} save={save} />
          ) : null}
          <div className="divide-y divide-border/60 rounded-lg border border-border/70 px-3">
            <PriorityList
              {...props}
              label={gt`Preferred models`}
              items={routing.general ?? []}
              onChange={(general) => save({ general })}
            />
            {taskControls ? (
              <PriorityList
                {...props}
                label={gt`Large-task preference`}
                largeTask
                items={routing.largeTask ?? []}
                onChange={(largeTask) => save({ largeTask })}
              />
            ) : null}
          </div>
          <label className="flex items-center justify-between gap-4">
            {gt`Let the agent choose a better fit from my list`}
            <Switch
              checked={routing.flexible ?? true}
              onCheckedChange={(flexible) => save({ flexible })}
            />
          </label>
          <details open={MODEL_ROUTING_TIERS.some((tier) => routing[tier]?.length)}>
            <summary className="cursor-pointer font-medium">{gt`Advanced · Override by task size`}</summary>
            <div className="mt-2 divide-y divide-border/60 rounded-lg border border-border/70 px-3">
              {MODEL_ROUTING_TIERS.map((tier) => (
                <PriorityList
                  key={tier}
                  {...props}
                  label={labels[tier]}
                  advanced
                  items={routing[tier] ?? []}
                  onChange={(items) => save({ [tier]: items })}
                />
              ))}
            </div>
          </details>
          <div className="flex items-center justify-between gap-4">
            {gt`Check for new models while connected`}
            <div className="w-32 shrink-0">
              <Select
                value={String(routing.checkHours ?? 10)}
                onValueChange={(value) => {
                  const hours = Number(value);
                  if (
                    value !== null &&
                    (hours === 0 || hours === 6 || hours === 10 || hours === 24)
                  )
                    save({ checkHours: hours });
                }}
              >
                <SelectTrigger aria-label={gt`Check for new models while connected`} size="sm">
                  <SelectValue>
                    {routing.checkHours === 0
                      ? gt`Off`
                      : gt`Every ${{ hours: routing.checkHours ?? 10 }} hours`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {[6, 10, 24].map((hours) => (
                    <SelectItem
                      key={hours}
                      value={String(hours)}
                    >{gt`Every ${{ hours }} hours`}</SelectItem>
                  ))}
                  <SelectItem value="0">{gt`Off`}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            {gt`Suggest a change only for a clear mismatch in the current thread`}
            <Switch
              aria-label={gt`Suggest a change only for a clear mismatch in the current thread`}
              checked={routing.mismatchHint ?? true}
              onCheckedChange={(mismatchHint) => save({ mismatchHint })}
            />
          </div>
          <label className="grid gap-1.5">
            {gt`Extra preferences for dispatch only`}
            <Textarea
              key={JSON.stringify([props.environmentId, routing.rules])}
              size="sm"
              rows={2}
              maxLength={MODEL_ROUTING_RULES_LIMIT}
              placeholder={gt`For example, prefer the first complex task model for code reviews.`}
              defaultValue={routing.rules ?? ""}
              onBlur={(event) => {
                const rules = event.currentTarget.value.trim();
                if (rules !== (routing.rules ?? "")) save({ rules });
              }}
            />
          </label>
        </div>
      ) : null}
    </SettingsRow>
  );
}

function Discoveries({
  environmentId,
  save,
}: {
  environmentId: EnvironmentId;
  save: (patch: ModelRouting) => void;
}) {
  const gt = useGT();
  const settings = useScopedSettings();
  const { unread, ignore, pending, largePending, taskControls } = useModelDiscoveries(
    environmentId,
    settings,
  );
  if (!unread.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <h4 className="font-medium">{gt`New models (${{ count: unread.length }})`}</h4>
      {unread.map(({ key, name, account, providerInstanceId, model }) => {
        return (
          <div key={key} className="space-y-1.5 border-t border-border/60 pt-2">
            <p className="font-medium wrap-anywhere">
              {name} · {account}
            </p>
            {(["general", "largeTask"] as const).map((scope) => {
              const large = scope === "largeTask";
              if (!(large ? largePending : pending).has(key)) return null;
              const items = settings.modelRouting?.[scope] ?? [];
              const full = items.length >= MODEL_ROUTING_LIMIT;
              const candidate = { providerInstanceId, model };
              const choose = (next: readonly ModelRoutingCandidate[]) => save({ [scope]: next });
              return (
                <div className="flex flex-wrap items-center gap-1" key={scope}>
                  {taskControls ? (
                    <span className="min-w-32 flex-1 text-muted-foreground">
                      {large ? gt`Large-task preference` : gt`General preference`}
                    </span>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={full}
                    onClick={() => choose([candidate, ...items])}
                  >{gt`Make first choice`}</Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={full}
                    onClick={() => choose([...items, candidate])}
                  >{gt`Add as backup`}</Button>
                  {items.length ? (
                    <div className="w-fit max-w-full">
                      <Select
                        value={null}
                        onValueChange={(index) => {
                          if (index !== null)
                            choose(
                              items.map((item, i) => (i === Number(index) ? candidate : item)),
                            );
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Replace model`}>
                          <SelectValue>{gt`Replace model`}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {items.map((item, i) => (
                            <SelectItem
                              key={JSON.stringify([item.providerInstanceId, item.model])}
                              value={String(i)}
                            >
                              {item.model} · {item.providerInstanceId}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  ) : null}
                  <Button size="xs" variant="ghost" onClick={() => ignore(key, large)}>
                    {taskControls ? gt`Keep current preference` : gt`Ignore`}
                  </Button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function PriorityList({
  label,
  items,
  onChange,
  selection,
  advanced,
  largeTask,
  ...picker
}: PickerProps & {
  label: string;
  advanced?: boolean;
  largeTask?: boolean;
  items: readonly ModelRoutingCandidate[];
  onChange: (next: readonly ModelRoutingCandidate[]) => void;
}) {
  const gt = useGT();
  const move = (index: number, step: number) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    if (item) next.splice(index + step, 0, item);
    onChange(next);
  };
  const alreadyListed = (id: string, slug: string) =>
    items.some((item) => item.providerInstanceId === id && item.model === slug);
  const activeId =
    selection?.instanceId ?? picker.instanceEntries.find(isProviderInstancePickerReady)?.instanceId;
  return (
    <section aria-label={label} className="space-y-2 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h4 className="font-medium">{label}</h4>
          {!items.length ? (
            <span className="text-muted-foreground">
              {largeTask
                ? gt`Default · GPT-6.3 Astra`
                : advanced
                  ? gt`Use preferred models`
                  : gt`Current model`}
            </span>
          ) : null}
        </div>
        {activeId && items.length < MODEL_ROUTING_LIMIT ? (
          <ProviderModelPicker
            {...picker}
            activeInstanceId={activeId}
            model=""
            lockedProvider={null}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            triggerLabel={gt`Add model`}
            triggerAriaLabel={gt`Add model`}
            getModelDisabledReason={(id, slug) =>
              alreadyListed(id, slug)
                ? gt`Already added`
                : (picker.getModelDisabledReason?.(id, slug) ?? null)
            }
            onInstanceModelChange={(providerInstanceId, model) => {
              if (!alreadyListed(providerInstanceId, model))
                onChange([...items, { providerInstanceId, model }]);
            }}
          />
        ) : null}
      </div>
      {items.map(({ providerInstanceId, model, effort }, index) => {
        const entry = picker.instanceEntries.find((e) => e.instanceId === providerInstanceId);
        const visible = new Set(
          picker.modelOptionsByInstance.get(providerInstanceId)?.map((option) => option.slug),
        );
        const resolved =
          entry &&
          routingModel(
            entry.models.filter((m) => visible.has(m.slug)),
            model,
          );
        const choices = resolved && routingEffort(resolved)?.options;
        const selected = choices?.find((choice) => choice.id === effort);
        const unavailable =
          !resolved ||
          !isProviderInstancePickerReady(entry) ||
          entry.snapshot.auth.status === "unauthenticated" ||
          picker.getModelDisabledReason?.(providerInstanceId, resolved.slug) ||
          (effort && !selected);
        const following = model.includes("*");
        const pattern = following ? model : model.replace(/\d+(?:[.-]\d+)*/, "*");
        const replace = (next: ModelRoutingCandidate) =>
          onChange(items.map((item, i) => (i === index ? next : item)));
        return (
          <div
            key={JSON.stringify([providerInstanceId, model, index])}
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="w-4 text-center text-muted-foreground tabular-nums">{index + 1}</span>
            <div className="min-w-0 flex-1 basis-36">
              <div className="wrap-anywhere">
                {resolved?.name ?? model}{" "}
                <span className="text-muted-foreground">
                  · {entry?.displayName ?? providerInstanceId}
                </span>
              </div>
              {unavailable ? <span className="text-destructive">{gt`Unavailable`}</span> : null}
              {resolved &&
              (following || (pattern !== model && routingModel([resolved], pattern))) ? (
                <label className="mt-1 flex items-center gap-1.5 text-muted-foreground">
                  <Checkbox
                    checked={following}
                    disabled={alreadyListed(
                      providerInstanceId,
                      following ? resolved.slug : pattern,
                    )}
                    onCheckedChange={(checked) =>
                      replace({
                        providerInstanceId,
                        model: checked ? pattern : resolved.slug,
                        ...(effort ? { effort } : {}),
                      })
                    }
                  />
                  <span className="truncate">{gt`Follow ${{ pattern }}`}</span>
                </label>
              ) : null}
            </div>
            <div className="ml-auto flex items-center gap-1">
              {choices?.length || effort ? (
                <div className="w-fit max-w-40">
                  <Select
                    value={effort ?? ""}
                    onValueChange={(value) =>
                      replace({ providerInstanceId, model, ...(value ? { effort: value } : {}) })
                    }
                  >
                    <SelectTrigger size="sm" aria-label={gt`Reasoning effort`}>
                      <SelectValue>
                        {selected ? selected.label : (effort ?? gt`Agent decides`)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="">{gt`Agent decides`}</SelectItem>
                      {choices?.map((choice) => (
                        <SelectItem key={choice.id} value={choice.id}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}
              {items.length > 1 ? (
                <>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={gt`Move up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={gt`Move down`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Remove`}
                onClick={() => onChange(items.filter((_, i) => i !== index))}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
