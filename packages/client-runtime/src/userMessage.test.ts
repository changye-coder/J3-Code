import { describe, expect, it } from "vite-plus/test";

import { GuestMessageId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";

import { resolveUserMessageFileCards, resolveUserMessagePresentation } from "./userMessage.ts";

describe("resolveUserMessageFileCards", () => {
  const file = {
    type: "file" as const,
    id: "report",
    name: "report.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
  };
  const record = {
    ...file,
    version: 1 as const,
    kind: "file" as const,
    contextId: ComposerContextId.make("report"),
    label: file.name,
    attachmentId: file.id,
  };
  const context = { version: 1 as const, records: [record] };
  const reference = "[report.pdf](t3-context://v1/file/report)";

  it("shows file cards for bare attachments and bound file references", () => {
    for (const text of ["", " \n", reference]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toEqual([file]);
    }
    expect(
      resolveUserMessageFileCards({
        text: `${reference}\n${reference}`,
        attachments: [file],
        context,
      }),
    ).toEqual([file]);
  });

  it("keeps words and unavailable or non-file references in the bubble", () => {
    for (const text of [
      `read ${reference}`,
      "[missing.pdf](t3-context://v1/file/missing)",
      "[report.pdf](t3-context://v1/mention/report)",
    ]) {
      expect(resolveUserMessageFileCards({ text, attachments: [file], context })).toBeNull();
    }
    expect(resolveUserMessageFileCards({ text: reference, attachments: [file] })).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [file],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              kind: "file",
              contextId: record.contextId,
              label: file.name,
              payload: {},
            },
          ],
        },
      }),
    ).toBeNull();
    expect(
      resolveUserMessageFileCards({
        text: reference,
        attachments: [{ ...file, id: "other" }],
        context,
      }),
    ).toBeNull();
  });
});

describe("resolveUserMessagePresentation", () => {
  it("shows a guest's own words and name, not the attributed text the agent reads", () => {
    expect(
      resolveUserMessagePresentation({
        role: "user",
        createdBy: "user",
        text: "Message from guest Sam, sent by the owner:\n\nWhy?",
        context: {
          guest: {
            guestMessageId: GuestMessageId.make("guest-message:one"),
            name: "Sam",
            text: "Why?",
          },
        },
      }),
    ).toEqual({ text: "Why?", attribution: "guest", scheduledTaskId: undefined, guestName: "Sam" });
  });

  it("reconstructs original text and custom command details from expanded message text", () => {
    const expandedFirst = "请审查前端代码";
    const expandedSecond = "请审查服务端代码";
    const storedText = `先 ${expandedFirst}，再 ${expandedSecond}，暂时别改代码`;
    const firstStart = "先 ".length;
    const firstEnd = firstStart + expandedFirst.length;
    const secondStart = firstEnd + "，再 ".length;
    const secondEnd = secondStart + expandedSecond.length;

    const presentation = resolveUserMessagePresentation({
      role: "user",
      createdBy: "user",
      text: storedText,
      context: {
        customCommands: [
          {
            id: ComposerContextId.make("cmd_1"),
            commandName: "review",
            rawInvocation: "/review(前端)",
            expandedStart: firstStart,
            expandedEnd: firstEnd,
            parameters: [{ name: "target", value: "前端", source: "provided" }],
          },
          {
            id: ComposerContextId.make("cmd_2"),
            commandName: "review",
            rawInvocation: "/review(服务端)",
            expandedStart: secondStart,
            expandedEnd: secondEnd,
            parameters: [{ name: "target", value: "服务端", source: "provided" }],
          },
        ],
      },
    });

    expect(presentation.text).toBe("先 /review(前端)，再 /review(服务端)，暂时别改代码");
    expect(presentation.customCommands).toHaveLength(2);
    expect(presentation.customCommands?.[0]?.expandedPrompt).toBe(expandedFirst);
    expect(presentation.customCommands?.[1]?.expandedPrompt).toBe(expandedSecond);
  });
});
