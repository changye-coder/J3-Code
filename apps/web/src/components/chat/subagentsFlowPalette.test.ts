import type { CollaborationFlow } from "@t3tools/client-runtime/state/subagent-collaboration-view";
import { NodeId, ProviderDriverKind, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BRAID_MAX_SLOPE,
  computeBraidDensityScale,
  computeSpineSlope,
  deriveWorkerWaveSpec,
  resolveFlowBranchStatus,
  resolveFlowTimelineDispatches,
  resolveWorkerFlowPalettes,
  shouldBranchStayOpen,
  targetTrunkOpacities,
} from "./subagentsFlowPalette";

const baseIdentity = {
  providerInstanceId: ProviderInstanceId.make("provider-1"),
  driverKind: null as ProviderDriverKind | null,
  model: null as string | null,
  avatarPresetId: null,
  accentColor: null,
};

describe("subagentsFlowPalette", () => {
  it("applies the 4-tier color priority (accent > preset > sibling shift > fallback)", () => {
    const palettes = resolveWorkerFlowPalettes([
      {
        workerKey: "accent",
        identity: {
          ...baseIdentity,
          model: "claude-opus-4",
          accentColor: "#112233",
        },
      },
      {
        workerKey: "provider-accent",
        identity: { ...baseIdentity, model: "gemini-2.5-pro" },
        provider: { accentColor: "#445566", driver: ProviderDriverKind.make("antigravity") },
      },
      {
        workerKey: "gemini",
        identity: { ...baseIdentity, model: "gemini-2.5-flash" },
      },
      {
        workerKey: "chatgpt",
        identity: { ...baseIdentity, model: "gpt-5.4" },
      },
      {
        workerKey: "claude-1",
        identity: { ...baseIdentity, model: "claude-sonnet-4-5" },
      },
      {
        workerKey: "claude-2",
        identity: { ...baseIdentity, avatarPresetId: "claude", model: "custom-alias" },
      },
      {
        workerKey: "unknown-a",
        identity: { ...baseIdentity, model: "mystery-model-alpha" },
      },
      {
        workerKey: "unknown-b",
        identity: { ...baseIdentity, model: "mystery-model-alpha" },
      },
    ]);

    expect(palettes.get("accent")).toMatchObject({
      kind: "solid",
      color: "#112233",
      tier: "accent",
    });
    expect(palettes.get("provider-accent")).toMatchObject({
      kind: "solid",
      color: "#445566",
      tier: "accent",
    });
    expect(palettes.get("gemini")).toMatchObject({
      kind: "prism",
      presetId: "gemini",
      tier: "preset",
    });
    expect(palettes.get("chatgpt")).toMatchObject({
      kind: "mono",
      color: "var(--foreground)",
      presetId: "chatgpt",
      tier: "preset",
    });
    expect(palettes.get("claude-1")).toMatchObject({
      kind: "solid",
      color: "#D96A2B",
      presetId: "claude",
      tier: "preset",
    });
    const claudeSibling = palettes.get("claude-2")!;
    expect(claudeSibling.tier).toBe("preset-shifted");
    expect(claudeSibling.kind).toBe("solid");
    expect(claudeSibling.color.toLowerCase()).not.toBe("#d96a2b");

    const unknownA = palettes.get("unknown-a")!;
    const unknownB = palettes.get("unknown-b")!;
    expect(unknownA.tier).toBe("fallback");
    expect(unknownB.tier).toBe("fallback");
    expect(unknownA.color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("maintains an adaptive 6-strand trunk count from 1 to 6+ workers", () => {
    const visible = (workerCount: number) =>
      targetTrunkOpacities(workerCount).filter((op) => op > 0).length;

    expect(visible(1)).toBe(5);
    expect(visible(2)).toBe(4);
    expect(visible(3)).toBe(3);
    expect(visible(4)).toBe(2);
    expect(visible(5)).toBe(1);
    expect(visible(8)).toBe(1);
    expect(targetTrunkOpacities(5)[0]).toBe(0.24);
  });

  it("enforces branch continuity guard so only the final active/waiting turn stays open", () => {
    expect(shouldBranchStayOpen(false, "working")).toBe(false);
    expect(shouldBranchStayOpen(false, "attention")).toBe(false);
    expect(shouldBranchStayOpen(true, "working")).toBe(true);
    expect(shouldBranchStayOpen(true, "attention")).toBe(true);
    expect(shouldBranchStayOpen(true, "done")).toBe(false);
    expect(shouldBranchStayOpen(true, "failed")).toBe(false);

    expect(resolveFlowBranchStatus("running", false)).toBe("working");
    expect(resolveFlowBranchStatus("pending", false)).toBe("working");
    expect(resolveFlowBranchStatus("running", true)).toBe("attention");
    expect(resolveFlowBranchStatus("waiting", false)).toBe("attention");
    expect(resolveFlowBranchStatus("failed", false)).toBe("failed");
    expect(resolveFlowBranchStatus("completed", false)).toBe("done");
  });

  it("clamps spine slopes and scales braid density for very long threads", () => {
    const wave = deriveWorkerWaveSpec("thread:worker-1", 0);
    for (let y = 0; y <= 600; y += 17) {
      const slope = computeSpineSlope(wave, y, 1234, 1);
      expect(slope).toBeGreaterThanOrEqual(-BRAID_MAX_SLOPE);
      expect(slope).toBeLessThanOrEqual(BRAID_MAX_SLOPE);
    }
    expect(computeBraidDensityScale(8)).toBe(1);
    expect(computeBraidDensityScale(30)).toBeLessThan(1);
    expect(computeBraidDensityScale(200)).toBe(0.55);
  });

  it("synthesizes fallback dispatches from non-coordinator nodes when timeline is empty", () => {
    const flow: CollaborationFlow = {
      nodes: [
        {
          id: "coordinator",
          parentId: null,
          depth: 0,
          identity: {
            kind: "coordinator",
            label: "Coordinator",
            role: "coordinator",
            providerInstanceId: null,
            driverKind: null,
            model: "gemini-2.5-pro",
            effort: null,
          },
          status: "idle",
          isActive: false,
          childThreadId: null,
          remoteChild: null,
          subagentId: null,
          turnCount: 0,
          needsAttention: false,
        },
        {
          id: "thread:w1",
          parentId: "coordinator",
          depth: 1,
          identity: {
            kind: "subagent",
            label: "Bot Worker",
            role: "reviewer",
            providerInstanceId: null,
            driverKind: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
            effort: null,
            botId: "bot-1",
            avatarPresetId: "chatgpt",
          },
          status: "completed",
          isActive: false,
          childThreadId: ThreadId.make("w1"),
          remoteChild: null,
          subagentId: NodeId.make("s1"),
          turnCount: 2,
          needsAttention: false,
        },
      ],
      edges: [],
      timeline: {
        coordinator: {
          id: "coordinator",
          threadId: ThreadId.make("main"),
          identity: {
            kind: "coordinator",
            label: "Coordinator",
            role: "coordinator",
            providerInstanceId: null,
            driverKind: null,
            model: "gemini-2.5-pro",
            effort: null,
            isBot: false,
          },
          status: "idle",
          isActive: false,
        },
        dispatches: [],
      },
    };

    const dispatches = resolveFlowTimelineDispatches(flow);
    expect(dispatches).toHaveLength(1);
    expect(dispatches[0]).toMatchObject({
      workerKey: "thread:w1",
      parentWorkerKey: "coordinator",
      totalWorkerTurns: 2,
      title: "Bot Worker",
      identity: { isBot: true, avatarPresetId: "chatgpt" },
    });
  });
});
