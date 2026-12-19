import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  QH_CLIENT_LANGUAGE_CHANNEL,
  QH_CONNECT_LINKED_CHANNEL,
  WEB_LINK_OPEN_CHANNEL,
} from "../ipc/channels.ts";

export const isWebLink = (value: string) => {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === "http:" || protocol === "https:";
};

export const isWebPageFile = (path: string) => /\.x?html?$/i.test(path);

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

interface ClientLanguage {
  readonly localId: string;
  readonly language: string;
}

/** Restore a known language on this Windows installation, without copying a T3 profile. */
export function qhLanguageLaunch(args: readonly string[]): ClientLanguage | undefined {
  const flag = "--qh-language=";
  const raw = args[1];
  if (args.length !== 2 || !raw?.startsWith(flag) || raw.length > 64) return;
  const parts = raw.slice(flag.length).split(",");
  const [localId, language] = parts;
  if (
    parts.length !== 2 ||
    !localId ||
    !uuid.test(localId) ||
    !language ||
    !/^(?:system|[a-z]{2}(?:-[A-Z]{2})?)$/.test(language)
  )
    return;
  return { localId, language };
}

/** Only a direct, single-argument launch can select peers. Never parse paths, URLs or pairing codes. */
export function qhLinkedLaunch(args: readonly string[]): readonly string[] | undefined {
  const flag = "--qh-connect-linked=";
  const raw = args[1];
  if (args.length !== 2 || !raw?.startsWith(flag) || raw.length > 640) return;
  const ids = raw.slice(flag.length).split(",");
  if (ids.length < 2 || new Set(ids).size !== ids.length || !ids.every((id) => uuid.test(id)))
    return;
  return ids;
}

export class DesktopWebLinks extends Context.Service<
  DesktopWebLinks,
  {
    readonly receive: (url: string) => Effect.Effect<void>;
    readonly setClientLanguage?: (request: ClientLanguage) => Effect.Effect<void>;
    readonly connectLinked?: (ids: readonly string[]) => Effect.Effect<void>;
    readonly setRendererReady: (ready: boolean) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopWebLinks") {}

const make = Effect.gen(function* () {
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const pending: Array<string | readonly string[] | ClientLanguage> = [];
  let listening: Electron.WebContents | null = null;
  let detachListening: (() => void) | null = null;
  let rendererHasListened = false;

  const stopListening = () => {
    detachListening?.();
    detachListening = null;
    listening = null;
  };

  const flush = Effect.gen(function* () {
    if (listening === null || pending.length === 0) return;
    const window = yield* electronWindow.currentMainOrFirst;
    if (Option.isNone(window) || window.value.webContents !== listening) return;
    if (listening.isDestroyed()) {
      stopListening();
      return;
    }
    for (const entry of pending.splice(0)) {
      if (typeof entry === "string") listening.send(WEB_LINK_OPEN_CHANNEL, entry);
      else if ("localId" in entry)
        listening.send(QH_CLIENT_LANGUAGE_CHANNEL, entry.localId, entry.language);
      else listening.send(QH_CONNECT_LINKED_CHANNEL, entry);
    }
    yield* desktopWindow.activate.pipe(Effect.ignore);
  });

  const startListening = Effect.gen(function* () {
    const window = yield* electronWindow.currentMainOrFirst;
    if (Option.isNone(window) || window.value.webContents.isDestroyed()) return;
    const webContents = window.value.webContents;
    if (listening === webContents) return;
    stopListening();
    listening = webContents;
    rendererHasListened = true;
    const onNavigation = (
      event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
    ) => {
      if (event.isMainFrame && !event.isSameDocument) stopListening();
    };
    webContents.on("did-start-navigation", onNavigation);
    webContents.on("render-process-gone", stopListening);
    webContents.once("destroyed", stopListening);
    detachListening = () => {
      webContents.removeListener("did-start-navigation", onNavigation);
      webContents.removeListener("render-process-gone", stopListening);
      webContents.removeListener("destroyed", stopListening);
    };
  });

  const enqueue = Effect.fn("DesktopWebLinks.enqueue")(function* (
    entry: string | readonly string[] | ClientLanguage,
  ) {
    pending.push(entry);
    yield* flush;
    if (!rendererHasListened || Option.isSome(yield* electronWindow.main)) return;
    // macOS fires `activate` only on reopen, not when a link opens the app.
    yield* desktopWindow.activate.pipe(Effect.ignore);
  });
  return DesktopWebLinks.of({
    receive: enqueue,
    connectLinked: enqueue,
    setClientLanguage: enqueue,
    setRendererReady: Effect.fn("DesktopWebLinks.setRendererReady")(function (ready) {
      return ready ? startListening : Effect.sync(stopListening);
    }, Effect.andThen(flush)),
  });
});

export const layer = Layer.effect(DesktopWebLinks, make);
