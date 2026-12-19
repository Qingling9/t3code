import { assert, describe, it } from "@effect/vitest";
import * as NodeEvents from "node:events";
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
import * as DesktopWebLinks from "./DesktopWebLinks.ts";

const makeWindow = () => {
  const sent: Array<string> = [];
  const selections: Array<readonly string[]> = [];
  const languages: Array<readonly [string, string]> = [];
  const revealed: Array<unknown> = [];
  const open = () => {
    const webContents = Object.assign(new NodeEvents.EventEmitter(), {
      isDestroyed: () => false,
      send: (channel: string, url: string | readonly string[], language?: string) => {
        if (channel === QH_CLIENT_LANGUAGE_CHANNEL && typeof url === "string" && language)
          languages.push([url, language]);
        if (channel === WEB_LINK_OPEN_CHANNEL && typeof url === "string") sent.push(url);
        if (channel === QH_CONNECT_LINKED_CHANNEL && typeof url !== "string") selections.push(url);
      },
    });
    return { webContents } as unknown as Electron.BrowserWindow;
  };
  let window = Option.some(open());
  const reload = () => {
    if (Option.isSome(window)) {
      window.value.webContents.emit("did-start-navigation", {
        isMainFrame: true,
        isSameDocument: false,
      });
    }
  };
  const close = () => {
    const closed = window;
    window = Option.none();
    if (Option.isSome(closed)) closed.value.webContents.emit("destroyed");
  };
  const reopen = () => {
    window = Option.some(open());
  };
  const layer = DesktopWebLinks.layer.pipe(
    Layer.provide(
      Layer.succeed(DesktopWindow.DesktopWindow, {
        activate: Effect.sync(() => void revealed.push(window)),
      } as unknown as DesktopWindow.DesktopWindow["Service"]),
    ),
    Layer.provide(
      Layer.succeed(
        ElectronWindow.ElectronWindow,
        ElectronWindow.ElectronWindow.of({
          main: Effect.sync(() => window),
          currentMainOrFirst: Effect.sync(() => window),
          reveal: (target: Electron.BrowserWindow) => Effect.sync(() => void revealed.push(target)),
        } as unknown as ElectronWindow.ElectronWindow["Service"]),
      ),
    ),
  );
  return { sent, selections, languages, revealed, layer, reload, close, reopen };
};

describe("DesktopWebLinks", () => {
  it.effect(
    "applies only an explicit local language request, separate from web links and pairing",
    () => {
      const localId = "f15028d6-e22b-44db-87ea-b13f60f109b8";
      const arg = "--qh-language=" + localId + ",zh";
      const request = DesktopWebLinks.qhLanguageLaunch(["qh", arg]);
      assert.deepStrictEqual(request, { localId, language: "zh" });
      for (const incoming of [
        "t3code-qh://app/" + arg,
        "https://example.org/" + arg,
        "--qh-language=other,zh",
        arg + ",en",
        arg + "#token",
        arg + "\\path",
      ]) {
        assert.isUndefined(DesktopWebLinks.qhLanguageLaunch(["qh", incoming]));
      }
      assert.isUndefined(DesktopWebLinks.qhLanguageLaunch(["qh", arg, "--more"]));
      assert.isUndefined(DesktopWebLinks.qhLinkedLaunch(["qh", arg]));
      const { languages, selections, sent, layer } = makeWindow();
      return Effect.gen(function* () {
        const links = yield* DesktopWebLinks.DesktopWebLinks;
        assert.isDefined(links.setClientLanguage);
        yield* links.setClientLanguage(request!);
        assert.deepStrictEqual(languages, []);
        yield* links.setRendererReady(true);
        yield* links.receive(arg);
        assert.deepStrictEqual(languages, [[localId, "zh"]]);
        assert.deepStrictEqual(selections, []);
        assert.deepStrictEqual(sent, [arg]);
      }).pipe(Effect.provide(layer));
    },
  );
  it.effect(
    "only a direct selection of distinct ids reaches the linked client channel, once",
    () => {
      const from = "f15028d6-e22b-44db-87ea-b13f60f109b8";
      const to = "3c875bce-7ef6-46fb-a770-dd04da12f247";
      const flag = "--qh-connect-linked=";
      const arg = flag + from + "," + to;
      const ids = DesktopWebLinks.qhLinkedLaunch(["qh", arg]);
      assert.deepStrictEqual(ids, [from, to]);
      for (const input of [
        flag + from,
        flag + from + "," + from,
        "t3code-qh://app/" + arg,
        flag + from + ",https://example.com",
      ]) {
        assert.isUndefined(DesktopWebLinks.qhLinkedLaunch(["qh", input]));
      }
      assert.isUndefined(DesktopWebLinks.qhLinkedLaunch(["qh", arg, "https://example.org"]));
      const { sent, selections, layer } = makeWindow();
      return Effect.gen(function* () {
        const links = yield* DesktopWebLinks.DesktopWebLinks;
        assert.isDefined(links.connectLinked);
        yield* links.connectLinked(ids!);
        assert.deepStrictEqual(selections, []);
        yield* links.setRendererReady(true);
        yield* links.receive(arg);
        yield* links.setRendererReady(true);
        assert.deepStrictEqual(selections, [[from, to]]);
        assert.deepStrictEqual(sent, [arg]);
      }).pipe(Effect.provide(layer));
    },
  );
  it.effect("holds links until the renderer listens, then delivers them in order", () => {
    const { sent, revealed, layer } = makeWindow();
    return Effect.gen(function* () {
      const webLinks = yield* DesktopWebLinks.DesktopWebLinks;
      yield* webLinks.receive("https://example.com/first");
      yield* webLinks.receive("https://example.com/second");
      assert.deepStrictEqual(sent, []);

      yield* webLinks.setRendererReady(true);
      assert.deepStrictEqual(sent, ["https://example.com/first", "https://example.com/second"]);
      assert.strictEqual(revealed.length, 1);

      yield* webLinks.receive("https://example.com/third");
      assert.deepStrictEqual(sent.at(-1), "https://example.com/third");

      yield* webLinks.setRendererReady(false);
      yield* webLinks.receive("https://example.com/fourth");
      assert.strictEqual(sent.length, 3);
      assert.strictEqual(revealed.length, 2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("asks for a window when a link arrives after the main window closed", () => {
    const { sent, revealed, layer, close, reopen } = makeWindow();
    return Effect.gen(function* () {
      const webLinks = yield* DesktopWebLinks.DesktopWebLinks;
      close();
      yield* webLinks.receive("https://example.com/at-launch");
      assert.strictEqual(revealed.length, 0);

      reopen();
      yield* webLinks.setRendererReady(true);
      assert.deepStrictEqual(sent, ["https://example.com/at-launch"]);
      assert.strictEqual(revealed.length, 1);

      close();
      yield* webLinks.receive("https://example.com/after-close");
      assert.deepStrictEqual(sent, ["https://example.com/at-launch"]);
      assert.strictEqual(revealed.length, 2);

      reopen();
      yield* webLinks.setRendererReady(true);
      assert.deepStrictEqual(sent, [
        "https://example.com/at-launch",
        "https://example.com/after-close",
      ]);
    }).pipe(Effect.provide(layer));
  });
});
