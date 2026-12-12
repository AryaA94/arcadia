import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstallCard } from "./components/InstallCard";
import { useInstall } from "./pwa";

function fireInstallPrompt() {
  const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  e.prompt = vi.fn(async () => undefined);
  e.userChoice = Promise.resolve({ outcome: "accepted" });
  act(() => { window.dispatchEvent(e); });
  return e;
}

afterEach(() => vi.unstubAllGlobals());

describe("install support", () => {
  it("offers nothing until the browser says the app can be installed", () => {
    render(<InstallCard />);
    expect(screen.queryByRole("button", { name: /install/i })).not.toBeInTheDocument();
  });

  it("shows an Install button after beforeinstallprompt and triggers the browser prompt", async () => {
    render(<InstallCard />);
    const e = fireInstallPrompt();
    expect(e.defaultPrevented).toBe(true); // we take over the prompt so it can sit on the Profile page
    await userEvent.click(screen.getByRole("button", { name: /install/i }));
    expect(e.prompt).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /install/i })).not.toBeInTheDocument();
  });

  it("hides the card once installed", () => {
    const { result } = renderHook(() => useInstall());
    fireInstallPrompt();
    expect(result.current.mode).toBe("prompt");
    act(() => { window.dispatchEvent(new Event("appinstalled")); });
    expect(result.current.mode).toBe("none");
  });

  it("explains Add to Home Screen on iPhone Safari", () => {
    vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1" });
    render(<InstallCard />);
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
  });

  it("stays quiet when already running as an installed app", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("standalone"), addEventListener() {}, removeEventListener() {} }));
    render(<InstallCard />);
    fireInstallPrompt();
    expect(screen.queryByRole("button", { name: /install/i })).not.toBeInTheDocument();
  });
});
