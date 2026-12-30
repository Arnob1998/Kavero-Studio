export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.KAVERO_GENERATION_QUEUE === "worker") {
    const { startGenerationWorker } = await import("./modules/generation/services/generation-worker");
    startGenerationWorker();
  }
}
