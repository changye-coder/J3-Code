import { describe, expect, it } from "vite-plus/test";

import {
  findTerminalTurnFoldAssistantIndex,
  selectRetainedTurnFoldAssistantIds,
  selectTurnFoldSteerAnswerIds,
  turnItemFoldReplyEntry,
  type TurnFoldReplyEntry,
} from "./turnFoldReplies.ts";

describe("turnFoldReplies", () => {
  it("keeps the assistant context immediately before a user prompt or answered question", () => {
    const entries: TurnFoldReplyEntry[] = [
      { kind: "assistant", id: "early", text: "Checking the codebase." },
      { kind: "work" },
      {
        kind: "assistant",
        id: "context",
        text: "The pin icon is just the hover button on the highlighted row.",
      },
      { kind: "reasoning" },
      { kind: "work", toolName: "AskUserQuestion" },
      { kind: "question-answer" },
      { kind: "work" },
      { kind: "assistant", id: "final", text: "Sol round 2 is running." },
    ];
    expect([...selectRetainedTurnFoldAssistantIds(entries)]).toEqual(["context"]);

    // Codex tags pre-tool messages as commentary, and t3_ask_user leaves an unanswered prompt
    // while waiting for confirmation.
    const codexAskUserPending: TurnFoldReplyEntry[] = [
      { kind: "assistant", id: "progress", text: "Inspecting settings.", phase: "commentary" },
      { kind: "work" },
      {
        kind: "assistant",
        id: "plan",
        text: "Detailed explanation and split.",
        phase: "commentary",
      },
      { kind: "work", toolName: "t3-code.t3_ask_user" },
      turnItemFoldReplyEntry({ type: "user_input_request" }),
      { kind: "assistant", id: "final", text: "Please choose in the card.", phase: "final_answer" },
    ];
    expect([...selectRetainedTurnFoldAssistantIds(codexAskUserPending)]).toEqual(["plan"]);

    // Once the user answers that t3_ask_user prompt, the commentary explanation stays retained.
    const codexAskUserAnswered: TurnFoldReplyEntry[] = [
      ...codexAskUserPending.slice(0, 4),
      { kind: "question-answer" },
      codexAskUserPending[5]!,
    ];
    expect([...selectRetainedTurnFoldAssistantIds(codexAskUserAnswered)]).toEqual(["plan"]);

    // Other providers' question tools, bare user-prompt items, reversed ordering, and secret prompts.
    for (const promptEntries of [
      [{ kind: "work", toolName: "mcp__t3-code__t3_ask_user" }, { kind: "user-prompt" }],
      [{ kind: "work", toolName: "t3-code-thread_t3_ask_user" }],
      [{ kind: "work", toolName: "ask_user_question" }, { kind: "user-prompt" }],
      [{ kind: "user-prompt" }, { kind: "work", toolName: "t3_ask_user" }],
      [{ kind: "user-prompt" }],
      [
        { kind: "work", toolName: "t3-code.request_secret" },
        turnItemFoldReplyEntry({ type: "secret_request" }),
      ],
      [
        turnItemFoldReplyEntry({
          type: "dynamic_tool",
          toolName: "t3-code.tool_call",
          input: { name: "t3_ask_user", arguments: { questions: [] } },
        }),
        turnItemFoldReplyEntry({ type: "user_input_request" }),
      ],
      [
        turnItemFoldReplyEntry({
          type: "dynamic_tool",
          toolName: "mcp__t3-code__tool_call",
          input: { arguments: { name: "request_secret", arguments: { prompt: "API key" } } },
        }),
        turnItemFoldReplyEntry({ type: "secret_request" }),
      ],
      [
        turnItemFoldReplyEntry({
          type: "dynamic_tool",
          toolName: "t3-code.tool_call",
          proxiedToolName: "t3_ask_user",
        }),
      ],
    ] satisfies ReadonlyArray<ReadonlyArray<TurnFoldReplyEntry>>) {
      expect([
        ...selectRetainedTurnFoldAssistantIds([
          { kind: "work" },
          { kind: "assistant", id: "context", text: "Context", phase: "commentary" },
          ...promptEntries,
          { kind: "assistant", id: "final", text: "Waiting.", phase: "final_answer" },
        ]),
      ]).toEqual(["context"]);
    }

    // Ordinary tools via T3's deferred proxy, malformed/unrecognized proxy calls, and non-T3
    // tool_call proxies stay ordinary work and still block commentary before later prompts.
    for (const workItem of [
      {
        type: "dynamic_tool",
        toolName: "t3-code.tool_call",
        input: { name: "t3_thread_read", arguments: { threadId: "t1" } },
      },
      {
        type: "dynamic_tool",
        toolName: "t3-code.tool_call",
        input: {},
      },
      {
        type: "dynamic_tool",
        toolName: "t3-code.tool_call",
        input: '{"name":"t3_ask_user"}',
      },
      {
        type: "dynamic_tool",
        toolName: "other-server.tool_call",
        input: { name: "t3_ask_user" },
      },
      {
        type: "dynamic_tool",
        toolName: "tool_call",
        input: { name: "request_secret" },
      },
    ]) {
      expect([
        ...selectRetainedTurnFoldAssistantIds([
          { kind: "assistant", id: "progress", text: "Reading first.", phase: "commentary" },
          turnItemFoldReplyEntry(workItem),
          turnItemFoldReplyEntry({ type: "user_input_request" }),
          { kind: "assistant", id: "final", text: "Done.", phase: "final_answer" },
        ]),
      ]).toEqual([]);
    }

    // Tool approval pauses stay folded and do not retain preceding progress commentary.
    expect([
      ...selectRetainedTurnFoldAssistantIds([
        { kind: "assistant", id: "narration", text: "Running tests.", phase: "commentary" },
        turnItemFoldReplyEntry({ type: "approval_request" }),
        { kind: "work" },
        { kind: "assistant", id: "final", text: "Tests passed.", phase: "final_answer" },
      ]),
    ]).toEqual([]);
  });

  describe("a short sign-off after an answer", () => {
    const answer = {
      kind: "assistant",
      id: "answer",
      text: "Closed #25391, #24213, and #16016 as fixed, plus #16252 since it no longer occurs, each with a reason comment; #25623 was already closed, and #25632 is now updated with main merged in at 0a511f7.",
    } as const;
    const watch = { kind: "work", toolName: "mcp__t3-code__watch_pull_request" } as const;
    const retained = (...entries: TurnFoldReplyEntry[]) => [
      ...selectRetainedTurnFoldAssistantIds([
        ...entries,
        { kind: "assistant", id: "final", text: "Watching #25632." },
      ]),
    ];

    it("keeps the answer when only housekeeping separates them", () => {
      expect(retained(answer, watch)).toEqual(["answer"]);
      expect(retained(answer, { kind: "reasoning" })).toEqual(["answer"]);
      expect(
        retained(answer, watch, { kind: "assistant", id: "note", text: "The watch is on." }),
      ).toEqual(["answer"]);
      expect(
        retained({ ...answer, text: `Let me know if you want changes. ${answer.text}` }, watch),
      ).toEqual(["answer"]);
      expect(
        retained({ ...answer, text: `Now I'm confident the fix is right. ${answer.text}` }, watch),
      ).toEqual(["answer"]);
      // A long structured reply is an answer even when it opens like a progress note.
      expect(
        retained(
          {
            ...answer,
            text: `I'm reviewing the diff. Findings:\n\n- **Finding 1:** ${answer.text}\n- **Finding 2:** ${answer.text}`,
          },
          watch,
        ),
      ).toEqual(["answer"]);
    });
    it("keeps a long answer when one tool call separates them", () => {
      const longAnswer = { ...answer, text: `## Findings\n\n- ${answer.text}\n- ${answer.text}` };
      const edit = { kind: "work" } as const;
      expect(retained(longAnswer, edit)).toEqual(["answer"]);
      // Server paging sees a long reply as this placeholder and must agree.
      expect(retained({ ...answer, text: "x".repeat(400) }, edit)).toEqual(["answer"]);
      expect(retained(longAnswer, edit, edit)).toEqual([]);
      expect(retained(answer, edit)).toEqual([]);
    });
    it("excludes delivery=async messages from terminal selection and keeps them inline", () => {
      const asyncNote: TurnFoldReplyEntry = {
        kind: "assistant",
        id: "async-note",
        text: "Background job finished.",
        delivery: "async",
      };
      // Trailing async notification does not displace the non-async thin sign-off as terminal,
      // so the substantive answer before the sign-off is still retained alongside the async note.
      const withTrailingAsync: TurnFoldReplyEntry[] = [
        answer,
        watch,
        { kind: "assistant", id: "final", text: "Watching #25632." },
        asyncNote,
      ];
      expect(findTerminalTurnFoldAssistantIndex(withTrailingAsync)).toBe(2);
      expect([...selectRetainedTurnFoldAssistantIds(withTrailingAsync)]).toEqual([
        "async-note",
        "answer",
      ]);

      // When the only assistant message is async, there is no terminal reply boundary.
      const onlyAsync: TurnFoldReplyEntry[] = [{ kind: "work" }, asyncNote];
      expect(findTerminalTurnFoldAssistantIndex(onlyAsync)).toBe(-1);
      expect([...selectRetainedTurnFoldAssistantIds(onlyAsync)]).toEqual(["async-note"]);

      // Async notifications between steer and steer replies do not break steer-answer detection.
      const steeredWithAsync: TurnFoldReplyEntry[] = [
        { kind: "steer" },
        asyncNote,
        { kind: "assistant", id: "steer-ans", text: "Handled steer." },
        { kind: "assistant", id: "confirm", text: "All set." },
      ];
      expect([...selectTurnFoldSteerAnswerIds(steeredWithAsync)]).toEqual(["steer-ans"]);
      expect([
        ...selectTurnFoldSteerAnswerIds(steeredWithAsync, { includeConfirmingReply: true }),
      ]).toEqual(["steer-ans", "confirm"]);
    });
  });
});
