// Bind a verified backup to exactly one restored filesystem. Changing mounts
// invalidates the operator mapping without changing existing save receipts.
export function managedSaveLocation(physical: string, mapping?: string) {
  if (!mapping) return physical;
  const parts = /^([a-f0-9]{64}):([a-f0-9]{64})$/.exec(mapping);
  if (!parts || parts[1] !== physical) {
    throw new Error("Managed storage restore does not match this directory. Verify the restored files again.");
  }
  return parts[2];
}
