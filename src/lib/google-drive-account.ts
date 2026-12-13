import { fetchGoogleDrive, googleDriveResponseError } from "./google-drive-errors";

// Resolve identity from the exact token used for the operation, not an email or
// connection row that may have changed while the token was being refreshed.
export async function getGoogleDriveAccountId(token: string) {
  const response = await fetchGoogleDrive("https://www.googleapis.com/drive/v3/about?fields=user(permissionId)", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await googleDriveResponseError(response, "Unable to verify the connected Google account.");
  const payload = await response.json() as { user?: { permissionId?: unknown } };
  const id = payload.user?.permissionId;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(id)) throw new Error("Unable to verify the connected Google account.");
  return id;
}

export async function reserveGoogleDriveFileId(token: string) {
  const response = await fetchGoogleDrive("https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive&type=files", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await googleDriveResponseError(response, "Unable to reserve a Drive upload ID.");
  const payload = await response.json() as { ids?: unknown };
  if (!Array.isArray(payload.ids) || payload.ids.length !== 1 || typeof payload.ids[0] !== "string"
    || !/^[A-Za-z0-9_-]{10,200}$/.test(payload.ids[0])) throw new Error("Unable to reserve a Drive upload ID.");
  return payload.ids[0] as string;
}
