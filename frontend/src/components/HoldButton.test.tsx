import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HoldButton } from "./HoldButton";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const onConfirm = vi.fn();
  render(<HoldButton label="Remove Sam" onConfirm={onConfirm} holdMs={700}>X</HoldButton>);
  return { onConfirm, button: screen.getByRole("button", { name: "Remove Sam" }) };
}

it("confirms only after the pointer has been held for the full time", () => {
  const { onConfirm, button } = setup();
  fireEvent.pointerDown(button, { button: 0 });
  act(() => { vi.advanceTimersByTime(699); });
  expect(onConfirm).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(2); });
  expect(onConfirm).toHaveBeenCalledOnce();
});

it("does nothing if you let go early or slide off", () => {
  const { onConfirm, button } = setup();
  fireEvent.pointerDown(button, { button: 0 });
  act(() => { vi.advanceTimersByTime(300); });
  fireEvent.pointerUp(button);
  fireEvent.pointerDown(button, { button: 0 });
  act(() => { vi.advanceTimersByTime(300); });
  fireEvent.pointerLeave(button);
  act(() => { vi.advanceTimersByTime(2000); });
  expect(onConfirm).not.toHaveBeenCalled();
});

it("works from the keyboard by holding Enter, and a bare click (assistive technology) confirms at once", () => {
  const { onConfirm, button } = setup();
  fireEvent.keyDown(button, { key: "Enter" });
  act(() => { vi.advanceTimersByTime(750); });
  expect(onConfirm).toHaveBeenCalledOnce();
  fireEvent.click(button); // detail 0, no key held
  expect(onConfirm).toHaveBeenCalledTimes(2);
});
