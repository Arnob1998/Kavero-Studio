export function promptForCanvasGeneration(
  prompt: string,
  transparent: boolean,
  backgroundPreference: "auto" | "white" | "black",
) {
  if (!transparent) return prompt;
  const background =
    backgroundPreference === "black"
      ? "pure black (#000000)"
      : backgroundPreference === "white"
        ? "pure white (#ffffff)"
        : "whichever pure white (#ffffff) or pure black (#000000) background gives the strongest edge contrast";
  return `${prompt}

Create the requested object or illustration isolated on a perfectly flat ${background} background. The background must be a single solid color with no shadows, texture, gradients, reflections, or horizon line. Keep the subject fully inside the frame with clean edges so the background can be removed programmatically.`;
}
