import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScopeTrace, traceLayout } from "./ScopeTrace";

describe("score trace", () => {
  const series = [
    { points: 100, verified: true },
    { points: 0, verified: false },
    { points: 50, verified: true },
  ];

  it("draws verified and unverified as separate lines", () => {
    const l = traceLayout(series, 400, 140);
    expect(l.verified.match(/[ML]/g)).toHaveLength(2);
    expect(l.unverified.match(/[ML]/g)).toHaveLength(1);
    expect(l.dots).toHaveLength(3);
  });

  it("puts 100 at the top and 0 at the bottom, oldest on the left", () => {
    const l = traceLayout(series, 400, 140, 10);
    expect(l.dots[0].y).toBe(10);
    expect(l.dots[1].y).toBe(130);
    expect(l.dots[0].x).toBeLessThan(l.dots[2].x);
  });

  it("renders dashed amber for unverified and solid green for verified", () => {
    const { container } = render(<ScopeTrace series={series} />);
    const paths = [...container.querySelectorAll("path")];
    expect(paths.some((p) => p.getAttribute("stroke-dasharray") && p.getAttribute("stroke") === "var(--color-amber)")).toBe(true);
    expect(paths.some((p) => !p.getAttribute("stroke-dasharray") && p.getAttribute("stroke") === "var(--color-ok)")).toBe(true);
  });

  it("handles no scores and a single score", () => {
    expect(traceLayout([], 400, 140).dots).toEqual([]);
    expect(traceLayout([{ points: 80, verified: true }], 400, 140).dots[0].x).toBe(200);
    expect(() => render(<ScopeTrace series={[]} />)).not.toThrow();
  });
});
