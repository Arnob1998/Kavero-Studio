import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";

const include = ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.mjs"];
const windowsRemoval = "scripts/local-generation/install/removal.test.mjs";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "react",
  },
  test: {
    // Run real PowerShell/CIM and ACL checks without competing Vitest workers.
    ...(process.platform === "win32" && process.env.GITHUB_ACTIONS === "true"
      ? {
          projects: [
            {
              extends: true,
              test: { name: "windows-removal", include: [windowsRemoval], sequence: { groupOrder: 0 } },
            },
            {
              extends: true,
              test: {
                name: "remaining",
                include,
                exclude: [...configDefaults.exclude, windowsRemoval],
                sequence: { groupOrder: 1 },
              },
            },
          ],
        }
      : { include }),
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
  },
});
