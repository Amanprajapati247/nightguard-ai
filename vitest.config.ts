import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@nightguard/shared": path.resolve(rootDir, "packages/shared/src/index.ts")
    }
  },
  test: {
    globals: true,
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: [
      "packages/shared/src/**/*.test.ts",
      "apps/api/src/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
      "apps/web/src/**/*.test.tsx"
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json-summary"],
      reportsDirectory: "./coverage",
      include: [
        "packages/shared/src/**/*.ts",
        "apps/api/src/**/*.ts",
        "apps/web/src/lib/**/*.ts"
      ],
      exclude: [
        "**/*.test.ts",
        "**/*.spec.ts",
        "**/scripts/**",
        "**/dist/**"
      ]
    }
  }
});
