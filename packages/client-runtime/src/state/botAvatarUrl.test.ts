import { describe, expect, it } from "vite-plus/test";

import { resolveBotAvatarUrlWithTicket } from "./botAvatarUrl.ts";

describe("resolveBotAvatarUrlWithTicket", () => {
  const path = `/api/bot-avatars/${"a".repeat(64)}.webp`;

  it("resolves server Bot avatar paths against the owning environment origin with a media ticket", () => {
    expect(resolveBotAvatarUrlWithTicket("https://remote.example.test", path, "ticket-1")).toBe(
      `https://remote.example.test${path}?wsTicket=ticket-1`,
    );
  });

  it("keeps the bare resolved URL without a ticket and leaves data URLs untouched", () => {
    expect(resolveBotAvatarUrlWithTicket("http://127.0.0.1:3773", path, null)).toBe(
      `http://127.0.0.1:3773${path}`,
    );
    const dataUrl = "data:image/webp;base64,aGVsbG8=";
    expect(resolveBotAvatarUrlWithTicket("http://127.0.0.1:3773", dataUrl, "ticket")).toBe(dataUrl);
  });
});
