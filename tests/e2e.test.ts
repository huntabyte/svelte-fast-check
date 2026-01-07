import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runFastCheck } from "../src/index";
import type { CheckResult, FastCheckConfig } from "../src/types";

const fixturesDir = resolve(import.meta.dir, "fixtures");

/** Helper to clean up cache directory after tests */
function cleanupCache(projectDir: string) {
  rmSync(resolve(projectDir, ".fast-check"), { recursive: true, force: true });
}

describe("svelte-fast-check E2E", () => {
  // Run project tests in parallel by caching results in beforeAll
  describe("valid-project", () => {
    const projectDir = resolve(fixturesDir, "valid-project");
    let result: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      result = await runFastCheck(config, { quiet: true });
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should pass with no errors", () => {
      expect(result.errorCount).toBe(0);
      expect(result.warningCount).toBe(0);
    });
  });

  describe("error-project", () => {
    const projectDir = resolve(fixturesDir, "error-project");
    let result: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      result = await runFastCheck(config, { quiet: true });
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should detect type errors", () => {
      expect(result.errorCount).toBeGreaterThan(0);
    });

    test("should report errors in .svelte files", () => {
      const svelteErrors = result.diagnostics.filter((d) =>
        d.originalFile.endsWith(".svelte"),
      );
      expect(svelteErrors.length).toBeGreaterThan(0);
    });

    test("should report errors in .ts files", () => {
      const tsErrors = result.diagnostics.filter(
        (d) =>
          d.originalFile.endsWith(".ts") &&
          !d.originalFile.endsWith(".spec.ts") &&
          !d.originalFile.endsWith(".test.ts"),
      );
      expect(tsErrors.length).toBeGreaterThan(0);
    });

    test("should report errors in .spec.ts and .test.ts test files", () => {
      const testErrors = result.diagnostics.filter(
        (d) =>
          d.originalFile.endsWith(".spec.ts") ||
          d.originalFile.endsWith(".test.ts"),
      );
      expect(testErrors.length).toBeGreaterThan(0);
    });

    test("should report errors in .stories.svelte files", () => {
      const storiesErrors = result.diagnostics.filter((d) =>
        d.originalFile.endsWith(".stories.svelte"),
      );
      expect(storiesErrors.length).toBeGreaterThan(0);
    });

    test("should map errors to original line numbers", () => {
      for (const diag of result.diagnostics) {
        expect(diag.originalLine).toBeGreaterThan(0);
      }
    });
  });

  describe("store-error-project", () => {
    const projectDir = resolve(fixturesDir, "store-error-project");
    let result: CheckResult;
    let rawResult: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      // Run both normal and raw mode in parallel
      [result, rawResult] = await Promise.all([
        runFastCheck(config, { quiet: true }),
        runFastCheck(config, { quiet: true, raw: true }),
      ]);
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should detect invalid store usage ($page when page is not a store)", () => {
      // When using $page but page doesn't have subscribe method:
      // - TS2769 occurs at __sveltets_2_store_get(page) in ignore region
      // - We find $page usage location and map the error there
      const storeErrors = result.diagnostics.filter(
        (d) => d.code === 2769 && d.originalFile.endsWith(".svelte"),
      );

      expect(storeErrors.length).toBeGreaterThan(0);

      // Should point to line 10 where $page is actually used (not comments)
      // Line 10: const currentPath = $page.url.pathname;
      expect(storeErrors[0].originalLine).toBe(10);
      expect(storeErrors[0].originalColumn).toBe(23);

      // Message should match svelte-check format
      expect(storeErrors[0].message).toContain("Cannot use 'page' as a store");
      expect(storeErrors[0].message).toContain("subscribe");
    });

    test("should not filter store errors even in ignore regions", () => {
      // The error should be preserved, not filtered as false positive
      expect(result.errorCount).toBeGreaterThan(0);
    });

    test("should preserve TS2769 in raw mode", () => {
      // TS2769 should be present in raw output (before sourcemap mapping)
      const storeErrors = rawResult.diagnostics.filter((d) => d.code === 2769);

      expect(storeErrors.length).toBeGreaterThan(0);
      expect(storeErrors[0].message).toContain("overload");
    });
  });

  describe("monorepo-project", () => {
    const projectDir = resolve(fixturesDir, "monorepo-project");
    let result: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      result = await runFastCheck(config, {
        quiet: true,
        svelteWarnings: false,
      });
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should find svelte files in web/ subdirectory based on tsconfig include", () => {
      // Should find and process svelte files in web/**/*.svelte
      // No errors expected in the valid monorepo project
      expect(result.errorCount).toBe(0);
    });

    test("should work with tsconfig include patterns like web/**/*.svelte", () => {
      // The monorepo fixture has tsconfig with include: ["web/**/*.svelte"]
      // Previously this would return "Found 0 .svelte files"
      // If we found the files, we should have processed them without errors
      expect(result.diagnostics).toBeDefined();
    });
  });

  describe("component-props-error (moduleResolution: NodeNext)", () => {
    const projectDir = resolve(fixturesDir, "component-props-error");
    let result: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      result = await runFastCheck(config, {
        quiet: true,
        svelteWarnings: false,
      });
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should detect invalid component prop", () => {
      // Fixes #5: NodeNext wasn't resolving .svelte to .svelte.tsx
      const propErrors = result.diagnostics.filter(
        (d) => d.code === 2353 && d.message.includes('"ga"'),
      );

      expect(propErrors.length).toBe(1);
      expect(propErrors[0].originalFile).toContain("App.svelte");
      expect(propErrors[0].originalLine).toBe(6);
    });
  });

  describe("warning-project (svelte compiler warnings)", () => {
    const projectDir = resolve(fixturesDir, "warning-project");
    let result: CheckResult;
    let resultNoWarnings: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      // Run both modes in parallel
      [result, resultNoWarnings] = await Promise.all([
        runFastCheck(config, { quiet: true }),
        runFastCheck(config, { quiet: true, svelteWarnings: false }),
      ]);
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should detect state_referenced_locally warning", () => {
      // Should have svelte compiler warning
      const svelteWarnings = result.diagnostics.filter(
        (d) => d.code === 0 && d.message.includes("state_referenced_locally"),
      );

      expect(svelteWarnings.length).toBeGreaterThan(0);
      expect(svelteWarnings[0].originalFile).toContain("App.svelte");
      expect(svelteWarnings[0].originalLine).toBe(7);
      // Column should be 1-based (17 points to 'c' in 'count')
      expect(svelteWarnings[0].originalColumn).toBe(17);
      expect(svelteWarnings[0].severity).toBe("warning");
    });

    test("should include svelte warning code in message", () => {
      const svelteWarnings = result.diagnostics.filter((d) =>
        d.message.includes("state_referenced_locally"),
      );

      expect(svelteWarnings.length).toBeGreaterThan(0);
      // Message should contain the warning code and docs link
      expect(svelteWarnings[0].message).toContain(
        "https://svelte.dev/e/state_referenced_locally",
      );
    });

    test("should skip svelte warnings with --no-svelte-warnings", () => {
      // Should have no svelte compiler warnings
      const svelteWarnings = resultNoWarnings.diagnostics.filter((d) =>
        d.message.includes("state_referenced_locally"),
      );

      expect(svelteWarnings.length).toBe(0);
    });

    test("should filter warnings by code via ignoreSvelteWarnings option", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };

      const resultFiltered = await runFastCheck(config, {
        quiet: true,
        ignoreSvelteWarnings: ["state_referenced_locally"],
      });

      const svelteWarnings = resultFiltered.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(0);
    });

    test("should filter warnings by code via config.ignoreSvelteWarnings", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
        ignoreSvelteWarnings: ["state_referenced_locally"],
      };

      const resultFiltered = await runFastCheck(config, { quiet: true });

      const svelteWarnings = resultFiltered.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(0);
    });

    test("incremental mode should use cache and invalidate on file change", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };

      const appPath = resolve(projectDir, "src/App.svelte");
      const originalContent = readFileSync(appPath, "utf-8");

      try {
        // First run - should compile and cache
        const result1 = await runFastCheck(config, {
          quiet: true,
          incremental: true,
        });
        const warnings1 = result1.diagnostics.filter(
          (d) => d.source === "svelte",
        );
        expect(warnings1.length).toBe(1);
        expect(warnings1[0].message).toContain("state_referenced_locally");

        // Second run - should use cache (same result)
        const result2 = await runFastCheck(config, {
          quiet: true,
          incremental: true,
        });
        const warnings2 = result2.diagnostics.filter(
          (d) => d.source === "svelte",
        );
        expect(warnings2.length).toBe(1);

        // Modify file to fix the warning
        const fixedContent = `<script lang="ts">
  let count = $state(0);

  // GOOD: Use $derived for reactive values
  let doubled = $derived(count * 2);

  function increment() {
    count += 1;
  }
</script>

<button onclick={increment}>
  Count: {count}, Doubled: {doubled}
</button>
`;
        writeFileSync(appPath, fixedContent);

        // Third run - cache should be invalidated, no warnings
        const result3 = await runFastCheck(config, {
          quiet: true,
          incremental: true,
        });
        const warnings3 = result3.diagnostics.filter(
          (d) => d.source === "svelte",
        );
        expect(warnings3.length).toBe(0);
      } finally {
        // Restore original content
        writeFileSync(appPath, originalContent);
      }
    });
  });

  describe("multiple-warning-project (filtering multiple warnings)", () => {
    const projectDir = resolve(fixturesDir, "multiple-warning-project");
    let resultAll: CheckResult;

    beforeAll(async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
      };
      resultAll = await runFastCheck(config, { quiet: true });
    });

    afterAll(() => {
      cleanupCache(projectDir);
    });

    test("should detect all 3 warnings without filter", () => {
      const svelteWarnings = resultAll.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(3);

      const codes = svelteWarnings.map(
        (d) => d.message.match(/svelte\.dev\/e\/(\w+)/)?.[1],
      );
      expect(codes).toContain("state_referenced_locally");
      expect(codes).toContain("a11y_unknown_role");
      expect(codes).toContain("element_invalid_self_closing_tag");
    });

    test("should filter 1 warning and show remaining 2", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
        ignoreSvelteWarnings: ["state_referenced_locally"],
      };
      const result = await runFastCheck(config, { quiet: true });

      const svelteWarnings = result.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(2);

      const codes = svelteWarnings.map(
        (d) => d.message.match(/svelte\.dev\/e\/(\w+)/)?.[1],
      );
      expect(codes).not.toContain("state_referenced_locally");
      expect(codes).toContain("a11y_unknown_role");
      expect(codes).toContain("element_invalid_self_closing_tag");
    });

    test("should filter 2 warnings and show remaining 1", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
        ignoreSvelteWarnings: ["state_referenced_locally", "a11y_unknown_role"],
      };
      const result = await runFastCheck(config, { quiet: true });

      const svelteWarnings = result.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(1);

      const codes = svelteWarnings.map(
        (d) => d.message.match(/svelte\.dev\/e\/(\w+)/)?.[1],
      );
      expect(codes).not.toContain("state_referenced_locally");
      expect(codes).not.toContain("a11y_unknown_role");
      expect(codes).toContain("element_invalid_self_closing_tag");
    });

    test("should filter all 3 warnings", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
        ignoreSvelteWarnings: [
          "state_referenced_locally",
          "a11y_unknown_role",
          "element_invalid_self_closing_tag",
        ],
      };
      const result = await runFastCheck(config, { quiet: true });

      const svelteWarnings = result.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(0);
    });

    test("should filter via CLI option overriding config", async () => {
      const config: FastCheckConfig = {
        rootDir: projectDir,
        srcDir: resolve(projectDir, "src"),
        ignoreSvelteWarnings: ["state_referenced_locally"], // config ignores 1
      };
      // CLI ignores different one - should override
      const result = await runFastCheck(config, {
        quiet: true,
        ignoreSvelteWarnings: ["a11y_unknown_role"],
      });

      const svelteWarnings = result.diagnostics.filter(
        (d) => d.source === "svelte",
      );
      expect(svelteWarnings.length).toBe(2);

      const codes = svelteWarnings.map(
        (d) => d.message.match(/svelte\.dev\/e\/(\w+)/)?.[1],
      );
      expect(codes).toContain("state_referenced_locally");
      expect(codes).not.toContain("a11y_unknown_role");
      expect(codes).toContain("element_invalid_self_closing_tag");
    });
  });
});
