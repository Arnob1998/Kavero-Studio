import type { PreparedPromptReference } from "./prompt-reference-files";

type WriteResult = { data: unknown; error: unknown; status: number };

export async function finishPromptTemplateSave(
  write: PromiseLike<WriteResult>,
  preparedReferences: PreparedPromptReference[],
) {
  const result = await Promise.resolve(write).catch(() => null);
  if (!result || result.status === 0) {
    return Response.json({
      error: "Save unconfirmed. Keep this draft open and reload the library in another tab before retrying.",
      preparedReferences,
    }, { status: 503 });
  }
  if (result.error) {
    const error = "Unable to save prompt template. Uploaded references are retained for retry.";
    return Response.json({ error, preparedReferences }, { status: 500 });
  }
  if (!result.data) {
    return Response.json({
      error: "This prompt changed or was removed. Reload the page before saving.",
      preparedReferences,
    }, { status: 409 });
  }
  return Response.json({ promptTemplate: result.data });
}
