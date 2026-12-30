import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Canvas, Rect } from "fabric";
import { useCanvasState } from "@/modules/canvas/hooks/use-canvas";
import { getCanvasDraft, saveCanvasDraft } from "@/modules/canvas/state/drafts";

async function orientation(editor) {
  const image = new Image();
  image.src = await editor.getPagePNG("page");
  await image.decode();
  if (image.width !== 2160 || image.height !== 2160) throw Error("Unexpected PNG dimensions");
  const pixels = document.createElement("canvas");
  pixels.width = pixels.height = 400;
  const context = pixels.getContext("2d");
  context.drawImage(image, 0, 0);
  const opaque = (x, y) => context.getImageData(x, y, 1, 1).data[3] === 255;
  const horizontal = opaque(300, 240);
  const vertical = opaque(240, 300);
  if (horizontal === vertical || !opaque(240, 240)) throw Error("Unexpected rectangle pixels");
  return horizontal ? "horizontal" : "vertical";
}

window.verifyEdit = async ({ stage, staleDraft }) => {
  let undoJson;
  let editor;
  const writes = [];
  function Fixture() {
    editor = useCanvasState({
      onCanvasChange(pageId, canvasJson, size) {
        // Simulate the undo snapshot winning a race with the final redo save.
        if (staleDraft && writes.length === 1) undoJson = canvasJson;
        writes.push(saveCanvasDraft({
          ownerId: "fixture", designId: "design", baseUpdatedAt: "v1", baseDesignUpdatedAt: "v1",
          pageId, canvasJson: undoJson ?? canvasJson, ...size,
        }));
      },
    });
    return null;
  }
  const root = createRoot(document.querySelector("main"));
  flushSync(() => root.render(createElement(Fixture)));
  const canvas = new Canvas();
  if (stage === "reload") {
    const draft = await getCanvasDraft("design", "page", "fixture");
    await canvas.loadFromJSON(JSON.parse(draft.canvasJson));
  } else {
    const rect = new Rect({ left: 120, top: 120, originX: "center", originY: "center", width: 80, height: 40 });
    rect.set("kaveroId", "shape");
    canvas.add(rect);
  }
  flushSync(() => {
    editor.registerCanvas("page", canvas);
    editor.setActiveCanvas("page");
  });
  const evidence = [await orientation(editor)];
  if (stage === "edit") {
    canvas.setActiveObject(canvas.item(0));
    flushSync(() => editor.updateSelectedObject({ angle: 270 }));
    for (const action of ["rotate", "undo", "redo"]) {
      const index = evidence.length - 1;
      if (action !== "rotate") editor[action]();
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (writes.length !== index + 1) throw Error("Expected one draft per edit at " + action);
      await writes[index];
      evidence.push(await orientation(editor));
      if (action === "rotate" && canvas.getActiveObject() !== canvas.item(0)) throw Error("Export lost selection");
    }
  }
  return evidence;
};
