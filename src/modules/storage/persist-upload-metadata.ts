import type { createAdminClient } from "@/lib/supabase/admin";

type UploadRow = Record<string, unknown> & { id: string; user_id: string };
type MetadataResult =
  | { status: "saved"; row: Record<string, unknown> }
  | { status: "failed"; safeToClean: boolean };

// An absent row after a transport error does not prove rollback: the transaction
// may still be running, or a committed save may already have been deleted. Do
// not replay it without a durable operation/deletion contract. Cleanup permission
// applies only to this fresh operation's definite rejection and confirmed absence.
export async function persistUploadMetadata(input: {
  admin: Pick<ReturnType<typeof createAdminClient>, "from">;
  table: "canvas_assets" | "generated_images" | "generation_runs";
  row: UploadRow;
  identity: Record<string, unknown>;
  returning?: string;
}): Promise<MetadataResult> {
  let writeError: unknown;
  try {
    const query = input.admin.from(input.table).insert(input.row);
    const result = input.returning ? await query.select(input.returning).single() : await query;
    if (!result.error && (!input.returning || result.data)) {
      return { status: "saved", row: (result.data ?? input.row) as unknown as Record<string, unknown> };
    }
    writeError = result.error;
  } catch (error) {
    writeError = error;
  }

  try {
    const { data, error } = await input.admin.from(input.table).select("*")
      .eq("id", input.row.id).eq("user_id", input.row.user_id).maybeSingle();
    if (error) return { status: "failed", safeToClean: false };
    if (data) {
      const identity = { ...input.identity, id: input.row.id, user_id: input.row.user_id };
      const matches = Object.entries(identity).every(([key, value]) => canonical(data[key]) === canonical(value));
      if (!matches) return { status: "failed", safeToClean: false };
      const row = input.returning
        ? Object.fromEntries(input.returning.split(",").map(column => column.trim()).map(column => [column, data[column]]))
        : data;
      return { status: "saved", row };
    }
    return { status: "failed", safeToClean: isDefiniteRejection(writeError) };
  } catch {
    return { status: "failed", safeToClean: false };
  }
}

function isDefiniteRejection(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string") return false;
  // SQL data/constraint errors and permission denial reject the statement.
  // HTTP/network errors, cancellation and transaction outcomes stay uncertain.
  return /^(22|23)[0-9A-Z]{3}$/.test(error.code) || error.code === "42501";
}

function canonical(value: unknown): string | undefined {
  if (Array.isArray(value)) return JSON.stringify(value.map(item => canonical(item) ?? "null"));
  if (value && typeof value === "object") return JSON.stringify(
    Object.entries(value).filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]),
  );
  return JSON.stringify(value);
}
