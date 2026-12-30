import { useAtomValue } from "@effect/atom-react";
import type { FavoriteDevice } from "@t3tools/client-runtime/qh-favorites";
import type { FavoriteData } from "@t3tools/contracts/qhFavorites";
import { REASONING_EFFORT_OPTION_IDS } from "@t3tools/contracts/model";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowLeftRightIcon, CheckIcon, LaptopIcon, MonitorIcon, ZapIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "../components/ui/dialog";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import type { Comparison, FavoriteReport } from "./qhFavoriteSession";

export const syncInfo = Atom.make<{ report: FavoriteReport; review: () => void } | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-qh-favorite-sync"),
);
export const pauseKey = "qh.favoriteSync.paused.v1";

export function FavoriteSyncControl() {
  const gt = useGT();
  const info = useAtomValue(syncInfo);
  const [paused, pause] = useLocalStorage(pauseKey, false, Schema.Boolean);
  if (!info) return null;
  const state = paused ? "paused" : info.report.status;
  const label =
    state === "conflict"
      ? gt({ context: "favorite sync computer" })`Review changes`
      : state === "paused"
        ? gt`Sync paused`
        : state === "synced"
          ? gt`Synced`
          : state === "blocked"
            ? gt`Check pairing`
            : state === "waiting"
              ? gt`Waiting for the other computer`
              : gt`Syncing…`;
  return (
    <div
      data-qh-sync={state}
      className="flex items-center gap-2 rounded-lg bg-muted/60 px-2 py-1.5 text-2xs"
    >
      <ArrowLeftRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 grow">
        <div className="font-medium">{gt`Sync favorite models`}</div>
        {state === "conflict" ? (
          <button
            type="button"
            className="cursor-pointer text-primary underline underline-offset-2"
            onClick={info.review}
          >
            {label}
          </button>
        ) : (
          <div className="text-muted-foreground">{label}</div>
        )}
      </div>
      <Button size="xs" variant="outline" onClick={() => pause(!paused)}>
        {paused ? gt`Resume` : gt`Pause`}
      </Button>
    </div>
  );
}

export function FavoriteSyncMark() {
  const pending = useAtomValue(syncInfo, (s) => s?.report.status === "conflict");
  return pending ? (
    <span
      aria-hidden
      data-qh-sync-mark=""
      className="absolute end-1 top-1 size-1.5 rounded-full bg-warning ring-1 ring-background"
    />
  ) : null;
}

function details(doc: FavoriteData, model: string, instanceId: string) {
  const items = doc.presets.find((r) => r.instanceId === instanceId && r.model === model)?.options;
  const effort = items?.find((o) => REASONING_EFFORT_OPTION_IDS.includes(o.id))?.value;
  const tier = items?.find((o) => o.id === "serviceTier")?.value;
  const fast =
    tier === undefined
      ? items?.some((o) => o.id === "fastMode" && o.value === true)
      : tier === "priority" || tier === "fast" || tier === "ultrafast";
  const label =
    effort === undefined
      ? null
      : String(effort)
          .replace(/^xhigh$/i, "Extra High")
          .replaceAll("_", " ")
          .replace(/^[a-z]/, (s) => s.toUpperCase());
  return { label, fast, ultra: tier === "ultrafast" };
}

function Choices({ doc }: { doc: FavoriteData }) {
  const gt = useGT();
  const models = doc.models ?? doc.presets;
  const id = usePrimaryEnvironmentId();
  const catalog = useEnvironmentProviders();
  const providers = id ? catalog.get(id) : undefined;
  return (
    <>
      {doc.models && models.length === 0 ? (
        <span className="text-xs text-muted-foreground">{gt`No favorites`}</span>
      ) : null}
      {models.map(({ instanceId, model }) => {
        const { label, fast, ultra } = details(doc, model, instanceId);
        return (
          <span
            key={JSON.stringify([instanceId, model])}
            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-border/60 py-2 text-xs"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {providers
                ?.find((p) => p.instanceId === instanceId)
                ?.models.find((m) => m.slug === model)?.name ?? model}
              {models.some((m) => m.model === model && m.instanceId !== instanceId)
                ? " · " + instanceId
                : ""}
            </span>
            <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
              {label ?? gt`Default`}
              {fast && (
                <span>
                  <ZapIcon
                    aria-label={ultra ? gt`Ultrafast` : gt`Fast`}
                    className="size-3 fill-current text-primary"
                  />
                </span>
              )}
            </span>
          </span>
        );
      })}
    </>
  );
}

export function FavoriteComparison({
  comparison,
  onClose,
  onChoose,
}: {
  comparison: Comparison;
  onClose: () => void;
  onChoose: (d: FavoriteDevice) => void;
}) {
  const [choice, choose] = useState<FavoriteDevice>("desktop");
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Favorite models differ`}</DialogTitle>
          <DialogDescription>{gt`Choose which settings to keep on both computers. Nothing changes until you confirm.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
            {(["desktop", "laptop"] as const).map((device) => {
              const selected = choice === device;
              const Icon = device === "desktop" ? MonitorIcon : LaptopIcon;
              return (
                <label
                  key={device}
                  className={cn(
                    "flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring",
                    selected ? "border-primary/60 bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <input
                    className="sr-only"
                    type="radio"
                    name="qh-favorite-source"
                    value={device}
                    checked={selected}
                    onChange={() => choose(device)}
                  />
                  <span className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium">
                    <Icon className="size-4 text-muted-foreground" />
                    {device === "desktop"
                      ? gt({ context: "favorite sync computer" })`Desktop`
                      : gt({ context: "favorite sync computer" })`Laptop`}
                    {!comparison.choices[device].models ? (
                      <span className="text-2xs text-muted-foreground">{gt`Automatic suggestions`}</span>
                    ) : null}
                    <span
                      className={cn(
                        "ms-auto grid size-4 place-items-center rounded-full border",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/60",
                      )}
                    >
                      {selected ? <CheckIcon className="size-3" /> : null}
                    </span>
                  </span>
                  <Choices doc={comparison.choices[device]} />
                </label>
              );
            })}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{gt`Later`}</Button>
          <Button onClick={() => onChoose(choice)}>
            {choice === "desktop" ? gt`Use desktop settings` : gt`Use laptop settings`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
