import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GameMotion } from "./GameMotion";

describe("GameMotion", () => {
  it.each([
    ["tiles", ".gm-tile", 7],
    ["digits", ".gm-wheel", 3],
    ["radar", ".gm-ring", 3],
    ["sonar", ".gm-ping", 3],
  ] as const)("draws the %s motion in the game's colour, hidden from assistive technology", (motion, part, count) => {
    const { container } = render(<GameMotion theme={{ accent: "#69e2ff", motion }} />);
    const layer = container.firstElementChild as HTMLElement;
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer).toHaveClass(`gm-${motion}`);
    expect(layer.style.getPropertyValue("--gm")).toBe("#69e2ff");
    expect(container.querySelectorAll(part)).toHaveLength(count);
    expect(layer.textContent).toBe(""); // digits are drawn by CSS, so no stray numbers land in the page text
  });

  it("draws nothing for a game without a theme, and says which mode it is in", () => {
    expect(render(<GameMotion theme={null} />).container).toBeEmptyDOMElement();
    expect(render(<GameMotion />).container).toBeEmptyDOMElement();
    expect(render(<GameMotion theme={{ accent: "#e5484d", motion: "radar" }} mode="launch" />).container.firstElementChild).toHaveAttribute("data-mode", "launch");
  });
});
