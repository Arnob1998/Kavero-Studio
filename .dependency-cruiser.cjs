// Check production runtime imports. Shared types and browser draft stores are legitimate.
const persistence = "^src/modules/generation/persistence/";
const serverSaves = persistence + "(save-api|save-service|save-storage|persist-generated-images)\\.ts$";
const browserStores = persistence + "(pending-output-store|submission-store)\\.ts$";

module.exports = {
  forbidden: [
    {
      name: "studio-does-not-import-cloud-operations",
      severity: "error",
      comment: "Keep hosted account controls and analytics in Kavero Cloud. Use Studio's deployment and provider interfaces.",
      from: { path: "^src/" },
      to: {
        path: [
          "^(?:src|@)/lib/(?:cloud-safety|cloud-telemetry|admin/(?:accounts|authorization))(?:/|\\.|$)",
          "(?:^|/node_modules/|^node_modules/)posthog-(?:js|node)(?:/|$)",
        ],
      },
    },
    {
      name: "no-runtime-cycles",
      severity: "error",
      comment: "Extract the shared contract or pass a dependency into the caller.",
      from: { path: "^src/" },
      to: { path: "^src/", circular: true },
    },
    {
      name: "modules-do-not-import-routes",
      severity: "error",
      comment: "Move shared behavior into a module and let the route import it.",
      from: { path: "^src/(modules|components|lib)/" },
      to: { path: "^src/app/" },
    },
    {
      name: "browser-does-not-run-server-saves",
      severity: "error",
      comment: "Use the generation save endpoint. Share receipt types through save-contract.",
      from: { path: ["^src/modules/generation/components/", browserStores] },
      to: { path: serverSaves, reachable: true },
    },
    {
      name: "server-saves-do-not-use-browser-state",
      severity: "error",
      comment: "Pass the output and owner explicitly. Keep drafts and React state in the browser.",
      from: { path: serverSaves },
      to: { path: ["^src/modules/generation/components/", browserStores], reachable: true },
    },
  ],
  options: {
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: false,
    doNotFollow: { path: "node_modules" },
    exclude: { path: "\\.(test|spec)\\.[cm]?[jt]sx?$" },
  },
};
