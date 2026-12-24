import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EvidenceStrip } from "./EvidenceStrip";
import { MapCanvas } from "./MapCanvas";
import { StatusBadge } from "./Status";

afterEach(cleanup);

describe("rendering dataset text", () => {
  it("escapes markup in labels and titles", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const { container } = render(
      <MapCanvas
        geometry={{ bounds: { min_x: 0, min_y: 0, max_x: 100, max_y: 100 }, footprint_cell_cm: 10, footprint: [[1, 1]] }}
        heatCellCm={10}
        heat={[{ cx: 1, cy: 1, value: 1, title: hostile }]}
        points={[{ x: 5, y: 5, kind: "won", title: hostile }]}
        highlights={[]}
        label={hostile}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).toContain("&lt;img");
  });

  it("draws an evidence strip with an accessible description", () => {
    const { getByRole } = render(
      <EvidenceStrip title="Share" domain={[0, 1]} format={(v) => `${Math.round(v * 100)}%`} rows={[{ label: "Earlier", point: 0.5, ci: [0.4, 0.6], reference: 0.2 }]} />,
    );
    expect(getByRole("img").getAttribute("aria-label")).toBe("Share. Earlier: 50% (interval 40% to 60%), reference 20%");
  });

  it("labels statuses in plain words", () => {
    const { getByText } = render(<StatusBadge status="not_consistent" />);
    expect(getByText("Did not hold")).toBeTruthy();
  });
});
