export const queueEnabled = () => ["worker", "client"].includes(process.env.KAVERO_GENERATION_QUEUE ?? "");

export function queueLimits() {
  function limit(name: string, fallback: number) {
    const raw = process.env[name] || String(fallback);
    if (!/^[1-9]\d?$/.test(raw) || Number(raw) > 32) throw new Error("Invalid queue limit " + name);
    return Number(raw);
  }
  const global = limit("KAVERO_QUEUE_CONCURRENCY", 2);
  return { global, perOwner: Math.min(global, limit("KAVERO_QUEUE_PER_OWNER", 1)) };
}
