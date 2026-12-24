import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, fetchJson } from "./api";

afterEach(() => vi.unstubAllGlobals());

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

describe("fetchJson", () => {
  it("sends parameters sorted, without empty values", async () => {
    const fetchMock = respond(200, { ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await fetchJson("tactical", { team_id: "79", map: "icebox", splits: null, side: "" });
    expect(fetchMock).toHaveBeenCalledWith("/api/tactical?map=icebox&team_id=79", expect.anything());
  });

  it("shows the server's error message", async () => {
    vi.stubGlobal("fetch", respond(409, { error: "Round replays need the match data loaded again." }));
    await expect(fetchJson("rounds", { team_id: "1", map: "x" })).rejects.toEqual(new ApiError("Round replays need the match data loaded again.", 409));
  });

  it("falls back to the status when the body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("oops", { status: 500 })));
    await expect(fetchJson("meta", { a: "1" })).rejects.toThrow("Request failed (500).");
  });
});
