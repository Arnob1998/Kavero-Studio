import type { BrowserSubmission } from "./submission-store";
export type Notice = BrowserSubmission & { revision: string };

export async function loadNotices(owner: string): Promise<Notice[]> {
  const rows: Notice[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith("kavero:recovery:" + encodeURIComponent(owner) + ":")) continue;
    const row = JSON.parse(localStorage.getItem(key) ?? "null");
    if (row?.ownerId === owner && typeof row.clientRunId === "string" && typeof row.revision === "string") rows.push(row);
  }
  return rows;
}

export async function hideNotice(row: Notice) {
  localStorage.setItem("kavero:recovery:" + encodeURIComponent(row.ownerId) + ":" + row.clientRunId, JSON.stringify(row));
}
