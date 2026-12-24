import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    setupFiles: ["./test/vitest.setup.ts"],
    // Tests start before the launch, and the ones about the new pricing set their own date.
    env: { NEW_PRICING_LAUNCHED_AT: "off" },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    server: {
      deps: {
        // Let passkey.test.ts substitute only the hardware verification boundary.
        inline: ["convex-test", "@better-auth/passkey"],
      },
    },
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/cypress/**",
      "**/.{idea,git,cache,output,temp}/**",
      "**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["convex/**/*.ts"],
      exclude: [
        "convex/_generated/**",
        "convex/betterAuth/_generated/**",
        "convex/betterAuth/generatedSchema.ts",
        "test/**",
      ],
    },
  },
});
