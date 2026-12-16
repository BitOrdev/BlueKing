import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  globalIgnores([
    ".next/**", "dist/**", ".wrangler/**", "next-env.d.ts",
    "artifacts/**", "scripts/vite/**", ".data/**", ".render-test-*/**",
  ]),
]);
