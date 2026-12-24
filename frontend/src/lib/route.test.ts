import { describe, expect, it } from "vitest";
import { buildHash, parseHash } from "./route";

describe("parseHash", () => {
  it("reads page and known parameters", () => {
    const r = parseHash("#/tactical?team=79&map=icebox&finding=defender:turret:-5:4");
    expect(r.page).toBe("tactical");
    expect(r.params.get("finding")).toBe("defender:turret:-5:4");
  });
  it("falls back to overview and drops unknown or unsafe parameters", () => {
    const r = parseHash("#/admin?team=<script>alert(1)</script>&evil=1&map=ascent");
    expect(r.page).toBe("overview");
    expect(r.params.get("team")).toBeNull();
    expect(r.params.get("evil")).toBeNull();
    expect(r.params.get("map")).toBe("ascent");
  });
  it("round-trips", () => {
    expect(parseHash(buildHash("brief", { team: "79", self: "1", map: null })).params.toString()).toBe("team=79&self=1");
  });
});
