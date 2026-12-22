import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { LayersPanel } from "./layers-panel";

const items = [2, 1, 0].map(level => ({ id: `layer-${level}`, label: `Shape ${level}`, kind: "shape", level, width: 100, height: 100 }));
function Panel({ move = vi.fn() }: { move?: (id: string, level: number) => void }) {
  const [selected, select] = useState<string | null>(null);
  return <LayersPanel layers={items} selectedLayerId={selected} selectLayer={select} draggingLayerId={null} dropLevel={null}
    setDraggingLayerId={() => {}} setDropLevel={() => {}} moveLayerToLevel={move} />;
}
describe("layer keyboard access", () => {
  it("has one tab stop and moves focus/selection with arrows and endpoints without bubbling canvas shortcuts", () => {
    render(<Panel />);
    const rows = screen.getAllByRole("option");
    expect(rows.map(row => row.tabIndex)).toEqual([0, -1, -1]);
    const bubble = vi.fn(); window.addEventListener("keydown", bubble);
    rows[0].focus(); fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(rows[1]).toHaveFocus(); expect(rows[1]).toHaveAttribute("aria-selected", "true");
    expect(rows.map(row => row.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(rows[1], { key: "End" }); expect(rows[2]).toHaveFocus();
    fireEvent.keyDown(rows[2], { key: "Home" }); expect(rows[0]).toHaveFocus();
    expect(bubble).not.toHaveBeenCalled(); window.removeEventListener("keydown", bubble);
  });
  it("reorders with Alt+arrows within bounds and retains pointer selection", () => {
    const move = vi.fn(); render(<Panel move={move} />);
    const rows = screen.getAllByRole("option");
    fireEvent.click(rows[1]); expect(rows[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(rows[1], { key: "ArrowUp", altKey: true }); expect(move).toHaveBeenCalledWith("layer-1", 2);
    fireEvent.keyDown(rows[0], { key: "ArrowUp", altKey: true }); expect(move).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(rows[1], { key: "ArrowDown", altKey: true }); expect(move).toHaveBeenLastCalledWith("layer-1", 0);
  });
  it("reveals selection without stealing focus from canvas controls", () => {
    const scroll = vi.fn(); const previous = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      render(<Panel />); const list = screen.getByRole("listbox");
      fireEvent.click(screen.getAllByRole("option")[2]);
      expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
      expect(list.contains(document.activeElement)).toBe(false);
    } finally { HTMLElement.prototype.scrollIntoView = previous; }
  });
});
