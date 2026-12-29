import {
  getDescriptorStringValue,
  isReasoningSelect,
  serviceTierSpeed,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { usesChatGptSharing } from "@t3tools/shared/usageLimits";
import { CheckIcon, ChevronDownIcon, SlidersHorizontalIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { memo, type CSSProperties, type PointerEvent, useId, useState } from "react";

import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { FastBolt } from "../components/chat/EffortGlyph";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import {
  getTraitsSectionVisibility,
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
import { useLocalStorage } from "../hooks/useLocalStorage";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "../components/ui/select";
import {
  favoriteList,
  resolveFavorite,
  useFavoritePresets,
  type FavoritePick,
} from "./qhFavoritePresets";

import "./QuickModelEffortBar.css";
import "./QhWorkspace.css";

const FAVORITES_STORAGE_KEY = "ql.favoriteModels.v1";

interface FavoriteModelRef {
  readonly instanceId: string;
  readonly model: string;
}

const PREFERRED_DEFAULT_MODELS = [
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "gemini-4-neon",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
];

interface PanelControls {
  readonly controls: React.ReactNode;
  readonly mode?: React.ReactNode;
  readonly temporary: React.ReactNode;
  readonly attachment: React.ReactNode;
  readonly project?: React.ReactNode;
  readonly note?: React.ReactNode;
  readonly inlineNote: boolean;
  readonly contextMeter?: React.ReactNode;
}

interface QuickModelPanel extends PanelControls {
  readonly currentModel: React.ReactNode;
  readonly shortcuts: React.ReactNode;
}

function providerRank(driver: ProviderDriverKind) {
  switch (String(driver)) {
    case "codex":
      return 0;
    case "antigravity":
      return 1;
    case "claudeAgent":
      return 2;
    default:
      return String(driver).toLowerCase().includes("claude") ? 2 : 3;
  }
}
function family(slug: string) {
  const key = slug.toLowerCase().split("/").at(-1) ?? slug;
  if (key.startsWith("gpt-")) return "0";
  if (key.startsWith("gemini-")) return "1";
  if (key.startsWith("claude-")) return "2";
  return key.split("-")[0] ?? key;
}

// Read inactive shortcuts from the same per-instance, per-model memory as the full picker.
// Reported values (and prompt-controlled effort) apply only to the currently shown model.
function describeShortcut(
  entry: ProviderInstanceEntry,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
  reported: ModelSelection | null | undefined,
  prompt: PromptUltrathink,
) {
  const traits = getTraitsSectionVisibility({
    provider: entry.driverKind,
    models: entry.models,
    model,
    modelOptions: options,
    promptUltrathink: prompt,
  });
  const selection = { instanceId: entry.instanceId, model, options: options ?? [] };
  const effort = traits.selectDescriptors.find(isReasoningSelect);
  const id =
    effort &&
    (traits.ultrathinkPromptControlled && effort === traits.primarySelectDescriptor
      ? "ultrathink"
      : getDescriptorStringValue(effort, selection, reported));
  const label = effort?.options.find((o) => o.id === id)?.label;
  const tier = traits.selectDescriptors.find((d) => d.id === "serviceTier");
  const value = tier && getDescriptorStringValue(tier, selection, reported);
  const speed = usesChatGptSharing(entry.snapshot)
    ? null
    : tier
      ? serviceTierSpeed(tier.options.find((o) => o.id === value))
      : options?.some((o) => o.id === "fastMode" && o.value === true) && traits.fastModeDescriptor
        ? "fast"
        : null;
  return { label, speed };
}

function compactModelName(option: AppModelOption): string {
  const base = (option.shortName || option.name || option.slug).trim();
  return base
    .replace(/^Gemini\s+/i, "G")
    .replace(/^Claude\s+/i, "")
    .replace(/^GPT-(\d+(?:\.\d+)*)[- ](Astra|Sol)$/i, "$1 $2")
    .replace(/^GNeon$/i, "Neon");
}

function FavoriteControls({
  entry,
  option,
  preset,
  onChange,
}: {
  entry: ProviderInstanceEntry;
  option: AppModelOption;
  preset: ReturnType<typeof resolveFavorite>;
  onChange: (pick: FavoritePick) => void;
}) {
  const gt = useGT();
  const { level, levels, effortId, speedId, speeds, selectedTier, pick } = preset;
  const change = (id: string, value: string | boolean) =>
    onChange({ ...pick, options: [...pick.options.filter((o) => o.id !== id), { id, value }] });
  const label = entry.displayName + " · " + option.name;
  if ((!effortId || levels.length < 2) && !speedId) return null;
  const choices = speeds.filter((item) => serviceTierSpeed(item));
  return (
    <div data-qh-preset-settings="" className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5">
      {effortId && levels.length > 1 && (
        <Select
          value={level?.id ?? null}
          items={levels.map((o) => ({ value: o.id, label: o.label }))}
          onValueChange={(value) => {
            if (value !== null) change(effortId, value);
          }}
        >
          <SelectTrigger
            size="compact"
            aria-label={label + " · " + gt`Reasoning effort`}
            data-qh-preset-effort=""
            className="min-w-28 flex-1"
          >
            <SelectValue placeholder={gt`Default`} />
          </SelectTrigger>
          <SelectPopup>
            {levels.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
      {speedId &&
        (selectedTier ? choices : [null]).map((o) => {
          const active = o ? selectedTier?.id === o.id : !!preset.speed;
          const ultra = !!o && serviceTierSpeed(o) === "ultrafast";
          const text = ultra ? "Ultrafast" : "Fast";
          return (
            <button
              key={o?.id ?? speedId}
              type="button"
              data-qh-preset-speed=""
              aria-pressed={active}
              aria-label={label + " · " + text}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-muted aria-pressed:border-primary/25 aria-pressed:bg-primary/10 aria-pressed:text-primary"
              onClick={() => change(speedId, o ? (active ? "default" : o.id) : !active)}
            >
              <FastBolt ultra={ultra} />
              {text}
            </button>
          );
        })}
    </div>
  );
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

function effortBand(value: string | undefined) {
  if (!value) return "regular";
  if (/^persistent$/i.test(value)) return "persistent";
  if (/^(?:max|ultra)$/i.test(value)) return "extended";
  return "regular";
}

function selectEffortAtPointer(event: PointerEvent<HTMLDivElement>, drag = false) {
  const group = event.currentTarget;
  let input = group.ownerDocument
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLInputElement>('input[type="radio"]');
  if (drag && group.hasAttribute("data-qh-vertical")) {
    // Use distance rather than a timer. The track sticks a little at each
    // boundary, most strongly when entering Persistent. Clicks and keys are exact.
    const frame = group.getBoundingClientRect();
    const choices = group.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    if (
      !frame.height ||
      !choices.length ||
      event.clientX < frame.left - 32 ||
      event.clientX > frame.right + 32
    )
      return;
    const y = ((event.clientY - frame.top) * choices.length) / frame.height;
    const next = Math.max(0, Math.min(choices.length - 1, Math.floor(y)));
    input = choices[next];
    if (!input || input.checked || input.disabled) return;
    const current = Array.from(choices).findIndex((c) => c.checked);
    const from = choices[current]?.parentElement?.dataset.qhBand;
    const to = input.parentElement?.dataset.qhBand;
    const step =
      to === "persistent" ? 0.38 : from === "persistent" ? 0.24 : to !== from ? 0.19 : 0.085;
    if (
      current >= 0 &&
      Math.abs(next - current) === 1 &&
      (next > current ? y - next : next + 1 - y) < step
    )
      return;
  }
  if (!input || !group.contains(input) || input.disabled) return;
  if (!drag || !input.checked) input.focus({ preventScroll: true });
  if (!input.checked) input.click();
}

function QuickModelTraits({
  traitsInput,
  disabledReason,
  allowSpeed,
  panel,
}: {
  readonly panel?: QuickModelPanel | undefined;
  readonly traitsInput: TraitsSelectionInput;
  readonly disabledReason: string | null;
  readonly allowSpeed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const name = useId();
  const traits = useTraitsSelection(traitsInput);
  if (traits.modelIsUnavailable) return panel ? <PanelActions panel={panel} /> : null;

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
  if (levels.length < 2 && !speeds.length) return panel ? <PanelActions panel={panel} /> : null;

  const speedButtons = speeds.map(({ id, ultra, active, description, toggle }) => {
    const label = ultra ? "Ultrafast" : "Fast";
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
          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 @max-[916px]/quick-model:px-1.5"
        >
          <FastBolt ultra={ultra} />
          {label}
        </button>
      </SharedTooltipTrigger>
    );
  });
  const rail =
    effort && levels.length >= 2 ? (
      <div
        role="radiogroup"
        aria-label={gt`推理强度`}
        data-ql-effort-slider="1"
        data-qh-vertical={panel ? "" : undefined}
        data-qh-selected-band={panel ? effortBand(current) : undefined}
        className={cn(
          "relative grid max-w-full select-none has-disabled:opacity-50",
          panel ? "touch-pan-x" : "touch-pan-y grid-flow-col auto-cols-fr",
        )}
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
            selectEffortAtPointer(event, true);
        }}
      >
        {selectedIndex >= 0 ? <span aria-hidden="true" data-ql-effort-thumb="" /> : null}
        {levels.map((option, index) => {
          const label = option.label;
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
                  data-qh-band={panel ? effortBand(option.id) : undefined}
                  data-qh-band-start={
                    panel &&
                    index > 0 &&
                    effortBand(option.id) !== effortBand(levels[index - 1]?.id)
                      ? ""
                      : undefined
                  }
                  className={cn(
                    "relative flex min-w-0 text-muted-foreground",
                    !panel && "h-10 flex-col items-center justify-end text-xs leading-4",
                  )}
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
              <span className="pointer-events-none whitespace-nowrap">{label}</span>
            </SharedTooltipTrigger>
          );
        })}
      </div>
    ) : null;
  if (panel)
    return (
      <PanelActions
        panel={panel}
        speedButtons={speedButtons}
        effort={
          rail && (
            <div data-qh-panel-effort="" data-qh-effort-band={effortBand(current)}>
              <div data-qh-panel-title="">
                <span>{gt`推理强度`}</span>
                <strong>{effort?.options.find((o) => o.id === current)?.label}</strong>
              </div>
              <div data-qh-recess="">{rail}</div>
            </div>
          )
        }
      />
    );
  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 @max-[916px]/quick-model:gap-x-1">
      {speedButtons}
      {rail}
    </div>
  );
}

function PanelActions({
  panel,
  speedButtons,
  effort,
}: {
  readonly panel: QuickModelPanel;
  readonly speedButtons?: React.ReactNode;
  readonly effort?: React.ReactNode;
}) {
  return (
    <>
      <div data-qh-current-settings="">
        {panel.currentModel}
        {effort}
      </div>
      <div data-qh-mode-group="">
        <div data-qh-panel-toggles="">
          {speedButtons}
          {panel.temporary}
        </div>
        {panel.mode}
      </div>
      {panel.shortcuts}
      {panel.inlineNote && panel.note}
      {panel.attachment || (!panel.inlineNote && panel.note) ? (
        <div data-qh-panel-attach="">
          {panel.attachment}
          {!panel.inlineNote && panel.note}
        </div>
      ) : null}
      {panel.contextMeter}
    </>
  );
}

export const QuickModelEffortBar = memo(function QuickModelEffortBar(props: {
  readonly panel?: PanelControls | undefined;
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
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { exact?: boolean; favorite?: FavoritePick },
  ) => void;
  readonly onOpenAllModels: () => void;
}) {
  const gt = useGT();
  const [storedFavorites, setStoredFavorites] = useLocalStorage(
    FAVORITES_STORAGE_KEY,
    null,
    favoriteList,
  );
  const presets = useFavoritePresets();
  const [configOpen, setConfigOpen] = useState(false);
  const favoritesId = useId();
  const [expandedThread, setExpandedThread] = useState<string | null>(null);
  const threadKey =
    props.panel?.inlineNote && props.routeKind === "server"
      ? scopedThreadKey(props.routeThreadRef)
      : null;
  const expanded = !threadKey || expandedThread === threadKey;
  const panel = props.panel;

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
  resolvedFavoriteItems.sort(
    (a, b) =>
      providerRank(a.driverKind) - providerRank(b.driverKind) ||
      a.instanceId.localeCompare(b.instanceId) ||
      family(a.option.slug).localeCompare(family(b.option.slug)),
  );
  const favoriteKeySet = new Set(effectiveFavorites.map((fav) => `${fav.instanceId}:${fav.model}`));

  const toggleFavorite = (instanceId: ProviderInstanceId, model: string) => {
    const key = `${instanceId}:${model}`;
    const base = [...effectiveFavorites];
    const next = favoriteKeySet.has(key)
      ? base.filter((fav) => `${fav.instanceId}:${fav.model}` !== key)
      : [...base, { instanceId, model }];
    setStoredFavorites(next);
  };

  const resetFavorites = () => {
    setStoredFavorites(null);
    presets.reset();
  };

  const availableProviders = props.providerInstanceEntries
    .toSorted((a, b) => providerRank(a.driverKind) - providerRank(b.driverKind))
    .filter(
      (entry) =>
        entry.enabled && (props.modelOptionsByInstance.get(entry.instanceId)?.length ?? 0) > 0,
    );

  if (availableProviders.length === 0 && !panel) return null;
  const selectedEntry = entryById.get(props.selectedInstanceId);
  const selectedOption = props.modelOptionsByInstance
    .get(props.selectedInstanceId)
    ?.find((item) => item.slug === props.selectedModel);
  const currentSummary =
    selectedEntry && panel
      ? describeShortcut(
          selectedEntry,
          props.selectedModel,
          traitsInput?.modelOptions ?? undefined,
          props.reportedModelSelection,
          props.promptUltrathink,
        )
      : null;
  const currentLabel = selectedOption?.name || selectedOption?.shortName || props.selectedModel;
  const currentSpeed =
    currentSummary?.speed === "ultrafast" ? "Ultrafast" : currentSummary?.speed ? "Fast" : null;

  const shortcuts = (
    <div
      data-qh-panel-models={panel ? "" : undefined}
      className={
        panel
          ? undefined
          : "flex min-w-0 flex-wrap items-center gap-1 @max-[916px]/quick-model:gap-0.5"
      }
    >
      {panel && (
        <div data-qh-panel-title="">
          {threadKey ? (
            <button
              type="button"
              data-qh-favorites-toggle=""
              aria-controls={favoritesId}
              aria-expanded={expanded}
              onClick={() => setExpandedThread(expanded ? null : threadKey)}
            >
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
              {gt`Favorite models`}
            </button>
          ) : (
            <span>{gt`Favorite models`}</span>
          )}
        </div>
      )}
      <div
        id={favoritesId}
        hidden={!expanded}
        data-qh-model-rows={panel ? "" : undefined}
        className={panel ? undefined : "contents"}
      >
        {expanded &&
          resolvedFavoriteItems.map((item, index) => {
            const isActive =
              item.instanceId === props.selectedInstanceId &&
              item.option.slug === props.selectedModel;
            const entry = entryById.get(item.instanceId);
            const previous = resolvedFavoriteItems[index - 1];
            const isGroupStart = previous && previous.instanceId !== item.instanceId;
            if (!entry) return null;
            const preset = resolveFavorite(
              entry,
              item.option.slug,
              presets.get(item.instanceId, item.option.slug),
            );
            const summary = panel ? { label: preset.level?.label, speed: preset.speed } : null;
            const matches =
              isActive &&
              (!panel ||
                (currentSummary?.label === preset.level?.label &&
                  currentSummary?.speed === preset.speed));
            const disabledReason = props.disabledReason ?? item.disabledReason;
            const shortcutBase = disabledReason
              ? gt`${{ provider: item.displayName }} · ${{ model: item.option.name }}（${{ reason: disabledReason }}）`
              : gt`切换至 ${{ provider: item.displayName }} · ${{ model: item.option.name }}`;
            const speedLabel =
              summary?.speed === "ultrafast" ? "Ultrafast" : summary?.speed ? "Fast" : null;
            const shortcutLabel = [shortcutBase, summary?.label, speedLabel]
              .filter(Boolean)
              .join(" · ");
            return (
              <SharedTooltipTrigger
                key={`${item.instanceId}:${item.option.slug}`}
                label={shortcutLabel}
                render={
                  <span
                    data-provider-start={isGroupStart ? "" : undefined}
                    className="inline-flex max-w-full"
                  />
                }
              >
                <button
                  type="button"
                  aria-label={shortcutLabel}
                  aria-pressed={matches}
                  disabled={Boolean(disabledReason)}
                  data-qh-preset={item.option.slug}
                  onClick={() =>
                    props.onProviderModelSelect(item.instanceId, item.option.slug, {
                      exact: true,
                      favorite: preset.pick,
                    })
                  }
                  data-ql-model-choice=""
                  className="inline-flex h-8 max-w-40 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45 @max-[916px]/quick-model:gap-1 @max-[916px]/quick-model:px-1.5 @max-[792px]/quick-model:px-1"
                >
                  <ProviderInstanceIcon
                    driverKind={item.driverKind}
                    displayName={item.displayName}
                    indicatorBackground="var(--background)"
                    className="size-3.5 shrink-0"
                    iconClassName="size-3.5"
                  />
                  <span className="truncate">{compactModelName(item.option)}</span>
                  {panel && (
                    <span data-qh-model-traits="" aria-hidden="true">
                      {summary?.label && <span className="truncate">{summary.label}</span>}
                      {speedLabel && <FastBolt ultra={summary?.speed === "ultrafast"} />}
                    </span>
                  )}
                </button>
              </SharedTooltipTrigger>
            );
          })}
      </div>
      <div
        data-qh-model-edit={panel ? "" : undefined}
        className={panel ? undefined : "inline-flex items-center"}
      >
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
          <PopoverPopup
            side="top"
            align="end"
            width="auto"
            className="w-[min(21rem,88vw)]"
            padding="none"
          >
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
              <div
                data-qh-preset-list=""
                className="flex max-h-[min(26rem,56dvh)] flex-col gap-2 overflow-y-auto pr-0.5"
              >
                {availableProviders.map((entry) => {
                  const models = (props.modelOptionsByInstance.get(entry.instanceId) ?? []).filter(
                    (m) => !m.isUnavailable,
                  );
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
                            <div
                              key={model.slug}
                              data-qh-preset-option={model.slug}
                              className={cn("rounded-lg", checked && "bg-accent/50")}
                            >
                              <button
                                aria-pressed={checked}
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
                              {checked && configOpen && (
                                <FavoriteControls
                                  entry={entry}
                                  option={model}
                                  preset={resolveFavorite(
                                    entry,
                                    model.slug,
                                    presets.get(entry.instanceId, model.slug),
                                  )}
                                  onChange={(options) =>
                                    presets.save(entry.instanceId, model.slug, options)
                                  }
                                />
                              )}
                            </div>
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

        {!panel && (
          <SharedTooltipTrigger
            label={props.disabledReason ?? gt`展开全部模型与详细设置`}
            render={<span className="inline-flex" />}
          >
            <button
              type="button"
              disabled={Boolean(props.disabledReason)}
              onClick={props.onOpenAllModels}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 @max-[916px]/quick-model:px-1"
            >
              <span>{gt`全部`}</span>
              <ChevronDownIcon className="size-3" />
            </button>
          </SharedTooltipTrigger>
        )}
      </div>
    </div>
  );
  const currentModel = panel && (
    <div data-qh-current-model="">
      <div data-qh-panel-title="">
        <span>{gt`Model in use`}</span>
        {panel.controls}
      </div>
      <SharedTooltipTrigger
        label={[selectedEntry?.displayName, currentLabel, currentSummary?.label, currentSpeed]
          .filter(Boolean)
          .join(" · ")}
        render={<span className="block min-w-0" />}
      >
        <button
          type="button"
          data-qh-model-current-choice=""
          disabled={Boolean(props.disabledReason)}
          aria-label={[gt`Model in use`, currentLabel, currentSpeed].filter(Boolean).join(" · ")}
          onClick={props.onOpenAllModels}
        >
          {selectedEntry && (
            <ProviderInstanceIcon
              driverKind={selectedEntry.driverKind}
              displayName={selectedEntry.displayName}
              indicatorBackground="var(--background)"
              className="size-4 shrink-0"
              iconClassName="size-4"
            />
          )}
          <strong className="min-w-0">
            {currentLabel.replace(/^(GPT-\d+(?:\.\d+)*)-(Astra|Sol)$/i, "$1 $2")}
          </strong>
          {currentSpeed && (
            <span
              data-qh-current-speed={currentSpeed}
              aria-hidden="true"
              className="inline-flex shrink-0"
            >
              <FastBolt ultra={currentSpeed === "Ultrafast"} />
            </span>
          )}
          <ChevronDownIcon className="size-3 shrink-0" />
        </button>
      </SharedTooltipTrigger>
    </div>
  );
  const actions = panel ? { ...panel, currentModel, shortcuts } : undefined;
  return (
    <div
      data-qh-floating={panel ? "" : undefined}
      data-ql-quick-model-bar="1"
      className={
        panel
          ? undefined
          : "@container/quick-model flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/40 px-2.5 py-1.5"
      }
    >
      {panel?.project}
      {!panel && shortcuts}
      {traitsInput ? (
        <QuickModelTraits
          traitsInput={traitsInput}
          panel={actions}
          disabledReason={props.disabledReason}
          allowSpeed={Boolean(
            selectedEntry?.enabled &&
            selectedEntry.isAvailable &&
            !usesChatGptSharing(selectedEntry.snapshot),
          )}
        />
      ) : actions ? (
        <PanelActions panel={actions} />
      ) : null}
    </div>
  );
});
