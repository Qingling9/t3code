import "~/index.css";
import { expect, it } from "vite-plus/test";
import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { fakeTimers, render, stubGlobal } from "../../test/render";
import { CODEX_PROVIDER, ENVIRONMENT_ID } from "../../test/fakeEnvironment";
import { environmentPresentations } from "../state/presentation";
import { FORCED_REFRESH_STORAGE_KEY } from "./quotaResetUtils";
import { SidebarQuotaWidget } from "./SidebarQuotaWidget";

it("keeps weekly resets aligned with the header and leaves markers in their own trailing column", async () => {
  const now = Date.parse("2026-09-03T12:00:00.000Z");
  using _clock = fakeTimers({ now });
  const at = (hours: number) => new Date(now + hours * 3600000).toISOString();
  const providers = ["codex", "antigravity", "claudeAgent"].map((driver, i) => ({
    ...CODEX_PROVIDER,
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    usageLimits: {
      checkedAt: at(0),
      windows: [
        {
          id: "weekly",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: 8 + i,
          windowDurationMins: 10080,
          resetsAt: at((6 - i) * 24 + 17),
        },
      ],
      ...(i === 2 ? { resetCredits: { availableCount: 2 } } : {}),
    },
  }));
  const data = new Map([
    [ENVIRONMENT_ID, { entry: { target: { label: "Test" } }, serverConfig: { providers } }],
  ]);
  const atom = environmentPresentations.presentationsWithProvidersAtom;
  const registry = AtomRegistry.make({ initialValues: [[atom, data]] });
  using stack = new DisposableStack();
  stack.defer(() => registry.dispose());
  stack.defer(registry.mount(atom));
  const reminder = JSON.stringify([{ driver: "codex", at: at(12), note: "Test" }]);
  using _storage = stubGlobal("localStorage", {
    getItem: (key: string) => (key === FORCED_REFRESH_STORAGE_KEY ? reminder : null),
  });
  using _fetch = stubGlobal("fetch", async () => Response.json({}));
  await using screen = await render(
    <RegistryContext value={registry}>
      <div style={{ width: 222 }}>
        <SidebarQuotaWidget />
      </div>
    </RegistryContext>,
  );
  const widget = screen.container.querySelector<HTMLElement>("[data-ql-quota]")!;
  const cells = Array.from(widget.querySelectorAll<HTMLElement>("[data-qh-weekly-countdown]"));
  expect(cells).toHaveLength(3);
  const rings = Array.from(widget.querySelectorAll<HTMLElement>("[data-qh-quota-ring]"));
  expect(rings).toHaveLength(3);
  expect(rings[0]!.textContent).toBe("92%");
  expect(
    rings[0]!.querySelector("circle[stroke-dasharray]")?.getAttribute("stroke-dasharray"),
  ).toBe("92 100");
  for (const ring of rings) {
    const r = ring.getBoundingClientRect(),
      value = ring.querySelector("span")!.getBoundingClientRect();
    expect(Math.abs(value.left + value.width / 2 - r.left - r.width / 2)).toBeLessThan(1);
    expect(value.width).toBeLessThan(r.width - 4);
  }
  const edge = cells[0]!.querySelector("button")!.getBoundingClientRect().right;
  const header = widget.querySelector("button > span:last-child")!;
  expect(header.getBoundingClientRect().right).toBeCloseTo(edge, 0);
  for (const cell of cells)
    expect(cell.querySelector("button")!.getBoundingClientRect().right).toBeCloseTo(edge, 0);
  for (const selector of ["[data-ql-reset-dot]", "[data-ql-forced-refresh-dot]"]) {
    const dot = widget.querySelector(selector)!;
    expect(dot.getBoundingClientRect().left).toBeGreaterThan(edge);
    expect(dot.getBoundingClientRect().right).toBeLessThanOrEqual(
      widget.getBoundingClientRect().right,
    );
  }
  expect(widget.scrollWidth).toBeLessThanOrEqual(widget.clientWidth);
});
