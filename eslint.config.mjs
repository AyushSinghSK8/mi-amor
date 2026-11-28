import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "scratch/**",
    "public/mediapipe/**",
  ]),
  // Narrowly scoped override for legacy Phase 3 Three.js test files that inspect internal particle buffers
  {
    files: [
      "tests/ambientDustRefinement.test.ts",
      "tests/desktopCompositionAndStemEmergence.test.ts",
      "tests/foliageColorCalibration.test.ts",
      "tests/sacredGeometryDisabled.test.ts",
      "tests/srgbLookupTable.test.ts",
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
]);

export default eslintConfig;
