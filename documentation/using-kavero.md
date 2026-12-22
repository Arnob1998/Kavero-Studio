# Using Kavero

[Documentation](README.md) / Using Kavero

## Choose how to generate

Open **Settings > Models** to configure a provider or review supported local models. Hosted providers require your own credentials; add them under **Settings > API keys**. Local models have separate hardware and licensing requirements described in [Local models](local-models.md).

Configuring an image model and configuring chat/orchestration models are separate tasks. A local image model does not automatically enable every Canvas AI workflow.

## Generate an image

Open **Generate**, choose a configured model, enter a prompt and adjust available settings. Add reference images where the selected workflow supports them. Submit once and wait for the result.

Save the result to **Gallery** or download it. Inference location and storage destination are independent: running on your GPU does not imply the output is saved to your local disk.

## Build a design

Open **Canvas**, create a design and add images, text and shapes. Arrange the layout, use pages for related variations, and export the result as PNG. Reuse saved images from Gallery and your own uploaded assets.

## Work with Copilot

Copilot uses the current canvas as context to propose changes. Review its suggestions before applying them, then continue shaping the design yourself. Configure a suitable planning/assistance model separately from your image model.

## Plan related images with Sequence

Use Sequence when an idea needs a set of images, such as a carousel, storyboard or campaign. Plan the related visuals and supply shared references to help keep their look connected. Review the plan before generation. Sequence availability depends on the chosen workflow; it is separate from the basic local image-generation path.

## Reuse work

Keep useful prompts and references in the prompt library. Library lists load in batches; **Load more** reveals more records rather than indicating an account storage limit. Use library search and refresh controls as appropriate.

## Recover an interrupted operation

If a save fails, retain the tab and use the save recovery action. Save recovery reuses the existing output. After an interrupted generation, use **Check previous generation** to inspect the original request rather than starting another potentially paid generation. **Open saved images** reads confirmed Gallery results.

Download retained results if browser storage reports a failure. Do not clear browser data or switch accounts as a recovery step. Missing or uncertain results do not prove a provider did not execute or charge for the request.

## Connect storage

The default Local Docker setup uses managed local storage. Deployments using Drive require **Settings > Storage > Connect Drive**. A Google login alone does not establish this separate storage connection. Ask your operator which destination is configured if you are unsure.

See [Troubleshooting](troubleshooting.md) for common problems and [Data and recovery reference](data-and-recovery.md) for exact compatibility behavior.

---

[Back to documentation](README.md)
