import { act, renderHook } from "@testing-library/react";
import * as fc from "fast-check";
import { Canvas, Rect } from "fabric";
import { afterEach, expect, it, vi } from "vitest";
import { useCanvasState } from "./use-canvas";

afterEach(() => vi.restoreAllMocks());

async function editor() {
  // jsdom has no raster surface. Keep Fabric selection, geometry and JSON real.
  const surface: Partial<CanvasRenderingContext2D> = {
    scale() {}, clearRect() {}, setTransform() {}, transform() {}, save() {}, restore() {},
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(surface as CanvasRenderingContext2D);
  const canvas = new Canvas(undefined, { renderOnAddRemove: false });
  vi.spyOn(canvas, "requestRenderAll").mockImplementation(() => {});
  const shape = new Rect({ width: 80, height: 40, left: 120, top: 150 });
  shape.set("kaveroId", "shape");
  canvas.add(shape);
  const change = vi.fn();
  const { result, unmount } = renderHook(() => useCanvasState({ onCanvasChange: change }));
  await act(async () => {
    result.current.registerCanvas("page", canvas);
    result.current.setActiveCanvas("page");
    canvas.setActiveObject(shape);
  });
  return { result, canvas, change, dispose: async () => { unmount(); await canvas.dispose(); } };
}

it("commits a signed sidebar rotation once and round-trips it through undo and redo", async () => {
  const { result, canvas, change, dispose } = await editor();
  try {
    act(() => result.current.updateSelectedObject({ angle: 270 }));
    expect(result.current.selectedObject).toBe(canvas.getActiveObject());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith("page", result.current.getCanvasJSON(), { width: 1080, height: 1080 });
    expect(JSON.parse(result.current.getCanvasJSON()).objects[0]).toMatchObject({ kaveroId: "shape", angle: -90 });
    await act(async () => result.current.undo());
    expect(canvas.item(0).angle).toBe(0);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
    await act(async () => result.current.redo());
    expect(canvas.item(0).angle).toBe(-90);
    expect(result.current.canRedo).toBe(false);
    expect(change).toHaveBeenCalledTimes(3);
  } finally {
    await dispose();
  }
});

it.each([
  ["rotate_object", { rotation: -270 }, { angle: 90 }],
  ["transform_object", { rotation: 270, width: 160, height: 120 }, { angle: -90, scaleX: 2, scaleY: 3 }],
  ["flip_object", { mode: "horizontal" }, { flipX: true, flipY: false }],
  ["set_object_perspective", { skewX: 12, skewY: -5 }, { skewX: 12, skewY: -5 }],
] as const)("%s selects its target and writes one undoable draft", async (tool, input, expected) => {
  const { result, canvas, change, dispose } = await editor();
  try {
    act(() => { canvas.discardActiveObject(); });
    await act(async () => {
      const outcome = await result.current.executeCanvasTool(tool, { objectId: "shape", ...input });
      expect(outcome).toMatchObject({ ok: true, changedObjectIds: ["shape"], selectedObjectIds: ["shape"] });
    });
    expect(result.current.selectedObject).toBe(canvas.item(0));
    expect(canvas.getActiveObject()).toBe(canvas.item(0));
    expect(change).toHaveBeenCalledTimes(1);
    expect(JSON.parse(change.mock.calls[0][1]).objects[0]).toMatchObject(expected);
    await act(async () => result.current.undo());
    expect(result.current.canUndo).toBe(false);
    expect(canvas.item(0)).toMatchObject({ angle: 0, scaleX: 1, scaleY: 1, flipX: false, skewX: 0, skewY: 0 });
    await act(async () => result.current.redo());
    expect(canvas.item(0)).toMatchObject(expected);
  } finally {
    await dispose();
  }
});

it("restores each document through undo and redo of generated edits", async () => {
  const edits = fc.uniqueArray(fc.record({
    left: fc.integer({ min: 121, max: 900 }),
    angle: fc.integer({ min: -179, max: 179 }),
    flipX: fc.boolean(),
  }), { minLength: 2, maxLength: 10, selector: edit => edit.left });

  await fc.assert(fc.asyncProperty(edits, fc.nat(), async (steps, offset) => {
    const { result, canvas, dispose } = await editor();
    const documentState = () => JSON.parse(result.current.getCanvasJSON());
    try {
      const documents = [documentState()];
      for (const step of steps) {
        act(() => result.current.updateSelectedObject(step));
        const current = documentState();
        expect(current.objects).toMatchObject([{ kaveroId: "shape", ...step }]);
        documents.push(current);
      }

      function checkHistory(index: number) {
        expect(documentState()).toEqual(documents[index]);
        expect(result.current.canUndo).toBe(index > 0);
        expect(result.current.canRedo).toBe(index < steps.length);
      }

      for (let index = steps.length - 1; index >= 0; index--) {
        await act(async () => result.current.undo());
        checkHistory(index);
      }
      for (let index = 1; index <= steps.length; index++) {
        await act(async () => result.current.redo());
        checkHistory(index);
      }

      const branch = offset % steps.length;
      for (let index = steps.length - 1; index >= branch; index--) {
        await act(async () => result.current.undo());
        checkHistory(index);
      }
      act(() => {
        canvas.setActiveObject(canvas.item(0));
        result.current.updateSelectedObject({ top: 300 });
      });
      const replacement = structuredClone(documents[branch]);
      replacement.objects[0].top = 300;
      expect(documentState()).toEqual(replacement);
      expect(result.current.canRedo).toBe(false);
      await act(async () => result.current.redo());
      expect(documentState()).toEqual(replacement);
      await act(async () => result.current.undo());
      expect(documentState()).toEqual(documents[branch]);
      await act(async () => result.current.redo());
      expect(documentState()).toEqual(replacement);
    } finally {
      await dispose();
    }
  }), { numRuns: 50 });
}, 20_000);
