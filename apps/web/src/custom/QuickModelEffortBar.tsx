import {
  isReasoningSelect,
  serviceTierSpeed,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { usesChatGptSharing } from "@t3tools/shared/usageLimits";
import { CheckIcon, ChevronDownIcon, SlidersHorizontalIcon } from "lucide-react";
import { msg, useGT, useMessages } from "gt-react";
import { memo, type CSSProperties, type PointerEvent, useId, useState } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { FastBolt } from "../components/chat/EffortGlyph";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import {
  ULTRATHINK_IN_BODY_NOTE,
  type PromptUltrathink,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "../components/chat/TraitsPicker";
import { resolveComposerTraitsInput } from "../components/chat/composerProviderState";
import { useApplyThreadModelPick } from "../components/chat/useApplyThreadModelPick";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import type { AppModelOption } from "../modelSelection";
import type { ProviderInstanceEntry } from "../providerInstances";
import type { DraftId } from "../composerDraftStore";

import "./QuickModelEffortBar.css";

const FAVORITES_STORAGE_KEY = "ql.favoriteModels.v1";

interface FavoriteModelRef {
  readonly instanceId: string;
  readonly model: string;
}

const PREFERRED_DEFAULT_MODELS = [
  "gemini-4-neon",
  "claude-opus-5-5",
  "gpt-6.3-astra",
  "claude-sonnet-5-5",
  "gpt-6.2-sol",
];

const EFFORT_SHORT_LABELS: Record<string, string> = {
  auto: msg("自动"),
  none: msg("关"),
  minimal: msg("极低"),
  low: msg("低"),
  medium: msg("中"),
  high: msg("高"),
  xhigh: msg("极高"),
  max: msg("最大"),
  ultra: msg("超强"),
  ultrathink: msg("深度"),
  persistent: msg("Persistent"),
};

function compactModelName(option: AppModelOption): string {
  const base = (option.shortName || option.name || option.slug).trim();
  return base
    .replace(/^Gemini\s+/i, "G")
    .replace(/^Claude\s+/i, "")
    .replace(/^GPT-/i, "GPT-");
}

function readStoredFavorites(): readonly FavoriteModelRef[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const items: FavoriteModelRef[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof (entry as Record<string, unknown>).instanceId === "string" &&
        typeof (entry as Record<string, unknown>).model === "string"
      ) {
        items.push({
          instanceId: (entry as Record<string, unknown>).instanceId as string,
          model: (entry as Record<string, unknown>).model as string,
        });
      }
    }
    return items;
  } catch {
    return null;
  }
}

function writeStoredFavorites(items: readonly FavoriteModelRef[] | null): void {
  if (typeof window === "undefined") return;
  try {
    if (items === null) {
      window.localStorage.removeItem(FAVORITES_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function buildDefaultFavorites(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>,
): readonly FavoriteModelRef[] {
  const availableEntries = entries.filter((entry) => entry.enabled && entry.isAvailable);
  const picked: FavoriteModelRef[] = [];
  const seen = new Set<string>();

  for (const slug of PREFERRED_DEFAULT_MODELS) {
    if (picked.length >= 4) break;
    for (const entry of availableEntries) {
      const models = modelOptionsByInstance.get(entry.instanceId) ?? [];
      if (models.some((m) => m.slug === slug && !m.isUnavailable)) {
        const key = `${entry.instanceId}:${slug}`;
        if (!seen.has(key)) {
          seen.add(key);
          picked.push({ instanceId: entry.instanceId, model: slug });
          break;
        }
      }
    }
  }

  if (picked.length < 4) {
    for (const entry of availableEntries) {
      if (picked.length >= 4) break;
      const models = modelOptionsByInstance.get(entry.instanceId) ?? [];
      const first = models.find((m) => !m.isUnavailable);
      if (first) {
        const key = `${entry.instanceId}:${first.slug}`;
        if (!seen.has(key)) {
          seen.add(key);
          picked.push({ instanceId: entry.instanceId, model: first.slug });
        }
      }
    }
  }
  return picked;
}

function selectEffortAtPointer(event: PointerEvent<HTMLDivElement>) {
  const group = event.currentTarget;
  const input = group.ownerDocument
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLInputElement>('input[type="radio"]');
  if (!input || !group.contains(input) || input.disabled) return;
  input.focus({ preventScroll: true });
  if (!input.checked) input.click();
}

function QuickModelTraits({
  traitsInput,
  disabledReason,
  allowSpeed,
}: {
  readonly traitsInput: TraitsSelectionInput;
  readonly disabledReason: string | null;
  readonly allowSpeed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const name = useId();
  const traits = useTraitsSelection(traitsInput);
  if (traits.modelIsUnavailable) return null;

  const effort = traits.selectDescriptors.find(isReasoningSelect);
  const levels = effort ? selectableProviderOptionChoices(effort) : [];
  const current = effort && traits.selectValue(effort);
  const selectedIndex = levels.findIndex((option) => option.id === current);
  const effortDisabled =
    disabledReason ?? (traits.ultrathinkInBodyText ? m(ULTRATHINK_IN_BODY_NOTE) : null);
  const tier = traits.selectDescriptors.find((descriptor) => descriptor.id === "serviceTier");
  const tiers = allowSpeed && tier ? selectableProviderOptionChoices(tier) : [];
  const standard = tiers.find((option) => option.id === "default");
  const fastMode = allowSpeed && traits.fastModeDescriptor;

  const speeds =
    tier && standard
      ? tiers.flatMap((option) => {
          const speed = serviceTierSpeed(option);
          if (!speed) return [];
          const active = traits.selectValue(tier) === option.id;
          return [
            {
              id: option.id,
              ultra: speed === "ultrafast",
              active,
              description: option.description,
              toggle: () => traits.changeSelect(tier, active ? standard.id : option.id),
            },
          ];
        })
      : fastMode
        ? [
            {
              id: fastMode.id,
              ultra: false,
              active: fastMode.currentValue === true,
              description: fastMode.label,
              toggle: () => traits.changeBoolean(fastMode.id, fastMode.currentValue !== true),
            },
          ]
        : [];
  if (levels.length < 2 && !speeds.length) return null;

  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 @max-[792px]/quick-model:gap-x-1">
      {speeds.map(({ id, ultra, active, description, toggle }) => {
        const label = ultra ? gt`Ultrafast` : gt`Fast`;
        return (
          <SharedTooltipTrigger
            key={id}
            label={disabledReason ?? description ?? label}
            render={<span className="inline-flex" />}
          >
            <button
              type="button"
              aria-pressed={active}
              disabled={Boolean(disabledReason)}
              onClick={toggle}
              data-ql-speed-choice=""
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 @max-[792px]/quick-model:px-1.5"
            >
              <FastBolt ultra={ultra} />
              {label}
            </button>
          </SharedTooltipTrigger>
        );
      })}
      {effort && levels.length >= 2 ? (
        <div
          role="radiogroup"
          aria-label={gt`推理强度`}
          data-ql-effort-slider="1"
          className="relative grid w-max max-w-full touch-pan-y grid-flow-col auto-cols-fr select-none has-disabled:opacity-50"
          style={
            {
              "--qh-levels": levels.length,
              "--qh-selected": selectedIndex,
            } as CSSProperties
          }
          onPointerDown={(event) => {
            if (effortDisabled || !event.isPrimary || event.button !== 0) return;
            // Keep the drag in this group, even over a disabled neighbor or outside the composer.
            event.currentTarget.setPointerCapture(event.pointerId);
            selectEffortAtPointer(event);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              selectEffortAtPointer(event);
          }}
        >
          {selectedIndex >= 0 ? <span aria-hidden="true" data-ql-effort-thumb="" /> : null}
          {levels.map((option, index) => {
            const short = EFFORT_SHORT_LABELS[option.id.toLowerCase()];
            const label = short ? m(short) : option.label;
            const checked = index === selectedIndex;
            return (
              <SharedTooltipTrigger
                key={option.id}
                label={
                  effortDisabled ??
                  option.description ??
                  gt`推理强度：${{ level: label }}（可拖动或点击刻度切换）`
                }
                render={
                  <label
                    data-ql-effort-step=""
                    className="relative flex h-10 min-w-0 flex-col items-center justify-end text-xs leading-4 text-muted-foreground"
                  />
                }
              >
                <input
                  type="radio"
                  name={name}
                  value={option.id}
                  checked={checked}
                  disabled={Boolean(effortDisabled)}
                  onChange={() => traits.changeSelect(effort, option.id)}
                  className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                />
                <span className="pointer-events-none max-w-full truncate px-1 @max-[792px]/quick-model:px-0.5">
                  {label}
                </span>
              </SharedTooltipTrigger>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export const QuickModelEffortBar = memo(function QuickModelEffortBar(props: {
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
  readonly draftId?: DraftId | null | undefined;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedInstanceId: ProviderInstanceId;
  readonly selectedModel: string;
  readonly selectedProviderModels: ServerProvider["models"];
  readonly composerModelOptions:
    | Readonly<Record<string, ReadonlyArray<ProviderOptionSelection> | undefined>>
    | null
    | undefined;
  readonly reportedModelSelection: ModelSelection | null | undefined;
  readonly promptUltrathink: PromptUltrathink;
  readonly onPromptEdit: (edit: (prompt: string) => string) => void;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly disabledReason: string | null;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null | undefined)
    | undefined;
  readonly onProviderModelSelect: (instanceId: ProviderInstanceId, model: string) => void;
  readonly onOpenAllModels: () => void;
}) {
  const gt = useGT();
  const [storedFavorites, setStoredFavorites] = useState<readonly FavoriteModelRef[] | null>(() =>
    readStoredFavorites(),
  );
  const [configOpen, setConfigOpen] = useState(false);

  const applyThreadModelPick = useApplyThreadModelPick();
  const applyRouteThreadModelPick = useStableCallback(() =>
    applyThreadModelPick(props.routeThreadRef),
  );

  const traitsInput = resolveComposerTraitsInput({
    provider: props.selectedProvider,
    instanceId: props.selectedInstanceId,
    ...(props.routeKind === "server"
      ? { threadRef: props.routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(props.routeKind === "draft" && props.draftId ? { draftId: props.draftId } : {}),
    model: props.selectedModel,
    models: props.selectedProviderModels,
    modelOptions: props.composerModelOptions?.[props.selectedInstanceId],
    reportedModelSelection: props.reportedModelSelection,
    promptUltrathink: props.promptUltrathink,
    onPromptEdit: props.onPromptEdit,
  });

  const entryById = new Map(
    props.providerInstanceEntries.map((entry) => [entry.instanceId, entry]),
  );

  const effectiveFavorites =
    storedFavorites !== null
      ? storedFavorites
      : buildDefaultFavorites(props.providerInstanceEntries, props.modelOptionsByInstance);

  const resolvedFavoriteItems: Array<{
    readonly instanceId: ProviderInstanceId;
    readonly driverKind: ProviderDriverKind;
    readonly displayName: string;
    readonly option: AppModelOption;
    readonly disabledReason: string | null | undefined;
  }> = [];
  for (const fav of effectiveFavorites) {
    const entry = entryById.get(fav.instanceId as ProviderInstanceId);
    if (!entry || !entry.enabled) continue;
    const models = props.modelOptionsByInstance.get(entry.instanceId) ?? [];
    const option = models.find((m) => m.slug === fav.model);
    if (!option || option.isUnavailable) continue;
    const lockedOut = props.lockedProvider !== null && entry.driverKind !== props.lockedProvider;
    const customReason = props.getModelDisabledReason?.(entry.instanceId, option.slug) ?? undefined;
    resolvedFavoriteItems.push({
      instanceId: entry.instanceId,
      driverKind: entry.driverKind,
      displayName: entry.displayName,
      option,
      disabledReason: lockedOut ? gt`当前对话已锁定提供商` : customReason,
    });
  }
  const favoriteKeySet = new Set(effectiveFavorites.map((fav) => `${fav.instanceId}:${fav.model}`));

  const toggleFavorite = (instanceId: ProviderInstanceId, model: string) => {
    const key = `${instanceId}:${model}`;
    const base = [...effectiveFavorites];
    const next = favoriteKeySet.has(key)
      ? base.filter((fav) => `${fav.instanceId}:${fav.model}` !== key)
      : [...base, { instanceId, model }];
    setStoredFavorites(next);
    writeStoredFavorites(next);
  };

  const resetFavorites = () => {
    setStoredFavorites(null);
    writeStoredFavorites(null);
  };

  const availableProviders = props.providerInstanceEntries.filter(
    (entry) =>
      entry.enabled && (props.modelOptionsByInstance.get(entry.instanceId)?.length ?? 0) > 0,
  );

  if (availableProviders.length === 0) return null;
  const selectedEntry = entryById.get(props.selectedInstanceId);

  return (
    <div
      data-ql-quick-model-bar="1"
      className="@container/quick-model flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/40 px-2.5 py-1.5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1 @max-[792px]/quick-model:gap-0.5">
        {resolvedFavoriteItems.map((item) => {
          const isActive =
            item.instanceId === props.selectedInstanceId &&
            item.option.slug === props.selectedModel;
          const disabledReason = props.disabledReason ?? item.disabledReason;
          const shortcutLabel = disabledReason
            ? gt`${{ provider: item.displayName }} · ${{ model: item.option.name }}（${{ reason: disabledReason }}）`
            : gt`切换至 ${{ provider: item.displayName }} · ${{ model: item.option.name }}`;
          return (
            <SharedTooltipTrigger
              key={`${item.instanceId}:${item.option.slug}`}
              label={shortcutLabel}
              render={<span className="inline-flex max-w-full" />}
            >
              <button
                type="button"
                aria-label={shortcutLabel}
                aria-pressed={isActive}
                disabled={Boolean(disabledReason)}
                onClick={() => props.onProviderModelSelect(item.instanceId, item.option.slug)}
                data-ql-model-choice=""
                className="inline-flex h-8 max-w-40 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45 @max-[792px]/quick-model:gap-1 @max-[792px]/quick-model:px-1"
              >
                <ProviderInstanceIcon
                  driverKind={item.driverKind}
                  displayName={item.displayName}
                  indicatorBackground="var(--background)"
                  className="size-3.5 shrink-0"
                  iconClassName="size-3.5"
                />
                <span className="truncate">{compactModelName(item.option)}</span>
              </button>
            </SharedTooltipTrigger>
          );
        })}

        <div className="inline-flex items-center">
          <Popover open={configOpen} onOpenChange={setConfigOpen}>
            <SharedTooltipTrigger
              label={gt`自定义常用模型列表`}
              render={<span className="inline-flex" />}
            >
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`自定义常用模型列表`}
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <SlidersHorizontalIcon className="size-3.5" />
              </PopoverTrigger>
            </SharedTooltipTrigger>
            <PopoverPopup side="top" align="start" className="w-72" padding="none">
              <div className="flex flex-col gap-2 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
                  <span className="font-semibold text-foreground">{gt`自定义常用模型`}</span>
                  <button
                    type="button"
                    onClick={resetFavorites}
                    className="cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
                  >
                    {gt`恢复默认`}
                  </button>
                </div>
                <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-0.5">
                  {availableProviders.map((entry) => {
                    const models = (
                      props.modelOptionsByInstance.get(entry.instanceId) ?? []
                    ).filter((m) => !m.isUnavailable);
                    if (models.length === 0) return null;
                    return (
                      <div key={entry.instanceId} className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                          <ProviderInstanceIcon
                            driverKind={entry.driverKind}
                            displayName={entry.displayName}
                            indicatorBackground="var(--popover)"
                            className="size-3.5 shrink-0"
                            iconClassName="size-3"
                          />
                          <span>{entry.displayName}</span>
                        </div>
                        <div className="flex flex-col gap-0.5 pl-1">
                          {models.map((model) => {
                            const checked = favoriteKeySet.has(`${entry.instanceId}:${model.slug}`);
                            return (
                              <button
                                key={model.slug}
                                type="button"
                                onClick={() => toggleFavorite(entry.instanceId, model.slug)}
                                className={cn(
                                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-2xs transition-colors",
                                  checked
                                    ? "bg-primary/10 font-medium text-foreground"
                                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                                )}
                              >
                                <span className="truncate">{model.name}</span>
                                {checked ? (
                                  <CheckIcon className="size-3 shrink-0 text-primary" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </PopoverPopup>
          </Popover>

          <SharedTooltipTrigger
            label={props.disabledReason ?? gt`展开全部模型与详细设置`}
            render={<span className="inline-flex" />}
          >
            <button
              type="button"
              disabled={Boolean(props.disabledReason)}
              onClick={props.onOpenAllModels}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 @max-[792px]/quick-model:px-1"
            >
              <span>{gt`全部`}</span>
              <ChevronDownIcon className="size-3" />
            </button>
          </SharedTooltipTrigger>
        </div>
      </div>

      {traitsInput ? (
        <QuickModelTraits
          traitsInput={traitsInput}
          disabledReason={props.disabledReason}
          allowSpeed={Boolean(
            selectedEntry?.enabled &&
            selectedEntry.isAvailable &&
            !usesChatGptSharing(selectedEntry.snapshot),
          )}
        />
      ) : null}
    </div>
  );
});
