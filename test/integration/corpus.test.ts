/**
 * The shared corpus of .elpx packages (https://github.com/ateeducacion/elpx-test-corpus): valid, edge
 * and invalid cases with expected results. Each case carries the fingerprint of what learners and
 * teachers see (metadata, navigation, iDevice content and settings); optimizing must never change it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { corpusPath, fingerprint, loadIndex, readCorpusFile, resourcesOf, stripResourcePaths, summarize } from 'elpx-test-corpus';
import { EXIT } from '../../src/cli/exit-codes.js';
import { removeDir, runCli, singleJson, tempDir } from '../helpers/cli.js';
import { nativeVideoAvailable } from '../helpers/native.js';

const { cases } = loadIndex();
const video = nativeVideoAvailable();

/** eXeLearning opens these and the optimizer does not yet (#91). it.fails turns red when it does. */
const NOT_OPENED_YET = ['edge/wrapped-in-folder', 'edge/nested-package'];
/** Every package eXeLearning opens and that is safe to read. */
const accepted = cases.filter((c) => c.expected.fingerprint && !NOT_OPENED_YET.includes(c.id));
/** Not a usable package, or one with an entry that climbs out of the extraction folder. */
const refused = cases.filter((c) => c.expected.errors.some((e) => /^(ZIP_|CONTENT_XML_|XML_|NESTED_|UNSAFE_)/.test(e)));
/** Leaves every file where it is and as many as there were, so the content must be identical. */
const KEEP_FILES = ['--remove-unused', 'off', '--deduplicate', 'off', '--normalize-names', 'off'];

/** Corpus diagnostic codes and the optimizer's own for the same finding. */
const CODES: Record<string, string> = {
  MISSING_RESOURCE: 'missing-resource',
  DUPLICATE_RESOURCE: 'duplicate-content',
  CASE_COLLISION: 'zip-case-collision',
  MALFORMED_JSON_PROPERTIES: 'json-properties-malformed',
  ORPHAN_PAGE: 'ode-orphan-page',
  DUPLICATE_ID: 'ode-duplicate-id',
  NO_PAGES: 'ode-missing-nav',
  MISSING_NAV_STRUCTURES: 'ode-missing-nav',
};

let dir: string;

beforeAll(async () => {
  dir = await tempDir('elpx-corpus-');
});
afterAll(async () => {
  await removeDir(dir);
});

/** Path in the temporary directory for the output of a case. */
function outputPath(id: string, suffix: string): string {
  return join(dir, `${id.replace('/', '_')}-${suffix}.elpx`);
}

/** Optimizes a corpus file through the CLI and returns the bytes it wrote. */
async function optimize(file: string, output: string, flags: string[] = []): Promise<Uint8Array> {
  const r = await runCli(['optimize', corpusPath(file), '--output', output, '--json', '--quiet', ...flags]);
  expect(r.code, r.stderr).toBe(EXIT.SUCCESS);
  return new Uint8Array(await readFile(output));
}

describe('optimizing a corpus package', () => {
  it.each(accepted)('$id: the content is identical when files are left as they are', async (c) => {
    const out = await optimize(c.file, outputPath(c.id, 'keep'), KEEP_FILES);
    expect(fingerprint(summarize(out))).toBe(c.expected.fingerprint);
    expect(resourcesOf(out)).toMatchObject({ missing: c.expected.resources.missing, unused: c.expected.resources.unused });
  });

  it.each(accepted)('$id: the default options change at most where files live', async (c) => {
    const out = await optimize(c.file, outputPath(c.id, 'default'));
    const original = summarize(readCorpusFile(c.file));
    expect(fingerprint(stripResourcePaths(summarize(out)))).toBe(fingerprint(stripResourcePaths(original)));
    // Renaming, merging and removing files breaks no reference; the ones that were broken stay reported.
    expect(resourcesOf(out).missing).toHaveLength(c.expected.resources.missing.length);
  });

  it.runIf(video)('valid/video: the video gets smaller and the content stays the same', async () => {
    const c = cases.find((x) => x.id === 'valid/video')!;
    const out = await optimize(c.file, outputPath(c.id, 'video'), KEEP_FILES);
    expect(out.length).toBeLessThan(c.size * 0.8);
    expect(fingerprint(summarize(out))).toBe(c.expected.fingerprint);
    expect(resourcesOf(out).present).toContain('content/resources/clip.mp4');
  });
});

describe('a corpus file that is not a usable package', () => {
  it.each(refused)('$id is refused and nothing is written', async (c) => {
    const output = outputPath(c.id, 'refused');
    const r = await runCli(['optimize', corpusPath(c.file), '--output', output, '--json', '--quiet']);
    expect(r.code).toBe(EXIT.INVALID_INPUT);
    await expect(access(output)).rejects.toThrow();
  });

  it.fails.each(NOT_OPENED_YET)('%s is optimized, as eXeLearning opens it (#91)', async (id) => {
    const c = cases.find((x) => x.id === id)!;
    await optimize(c.file, outputPath(c.id, 'opened'));
  });
});

describe('validating a corpus package', () => {
  /** Diagnostics of `validate --json`. */
  async function diagnostics(file: string): Promise<{ code: string; severity: string }[]> {
    const r = await runCli(['validate', corpusPath(file), '--json', '--quiet']);
    return singleJson<{ diagnostics: { code: string; severity: string }[] }>(r.stdout).diagnostics;
  }

  it.each(accepted.filter((c) => c.category === 'valid'))('$id has no errors', async (c) => {
    expect((await diagnostics(c.file)).filter((d) => d.severity === 'error')).toEqual([]);
  });

  const expected = accepted.flatMap((c) =>
    [...c.expected.errors, ...c.expected.warnings].filter((code) => code in CODES).map((code) => ({ id: c.id, file: c.file, code })),
  );
  it.each(expected)('$id reports $code', async ({ file, code }) => {
    expect((await diagnostics(file)).map((d) => d.code)).toContain(CODES[code]);
  });
});
