import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * Where the command-line tools the harness spawns actually live.
 *
 * Resolved the way an import is — by walking up from this module through parent
 * folders — never from the working directory. Paths built as
 * `resolve('node_modules/…')` worked only while a command ran from the repository root.
 * A role run's worktree has no `node_modules` of its own; the checkout's is linked
 * beside the worktrees, and only a lookup that walks up finds it. Every path here was
 * checked to resolve from the checkout on 2026-09-14.
 */

const require = createRequire(import.meta.url);

export const TSX_CLI = require.resolve('tsx/cli');

export const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');

/** `@playwright/mcp` exports only its package.json, so its CLI is found beside it. */
export const PLAYWRIGHT_MCP_DIR = dirname(require.resolve('@playwright/mcp/package.json'));

export const PLAYWRIGHT_MCP_CLI = join(PLAYWRIGHT_MCP_DIR, 'cli.js');

/**
 * The `node_modules` the harness's own tools were resolved from.
 *
 * Derived from a resolved tool path rather than from the working directory, for the reason this
 * whole module exists: a role run's worktree has no `node_modules` of its own. The test-first
 * probe creates a worktree and links a runner into it, and `resolve('node_modules')` there pointed
 * at a directory that does not exist — so the probe reported that it could not be set up, the
 * verdict became COULD NOT CHECK, and a run was failed by the harness's own path rather than by
 * anything a role did. Exactly the fault recorded against the subject worktree on 2026-09-24,
 * repeated in a new place.
 */
export const NODE_MODULES_DIR = (() => {
  const match = /^(.*[/\\]node_modules)[/\\]/.exec(PLAYWRIGHT_CLI);
  // A checkout with hoisted or linked dependencies could resolve the runner from outside any
  // `node_modules` at all. Returning the conventional path is no worse than guessing, and the
  // probe's own `symlinkSync` failure is what reports it, as `not-run` rather than a pass.
  return match?.[1] ?? join(process.cwd(), 'node_modules');
})();
