/**
 * The shared corpus of .elpx packages (https://github.com/ateeducacion/elpx-test-corpus): valid, edge
 * and invalid cases with expected results. Each case carries the fingerprint of what learners and
 * teachers see (metadata, navigation, iDevice content and settings); optimizing must never change it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { corpusPath, fingerprint, loadIndex, readCorpusFile, resourcesOf, stripResourcePaths, summarize } from 'elpx-test-corpus';
import { EXIT } from '../../src/cli/exit-codes.js';
import { removeDir, runCli, singleJson, tempDir } from '../helpers/cli.js';
import { nativeVideoAvailable } from '../helpers/native.js';

const { cases } = loadIndex();
const video = nativeVideoAvailable();

/** Packages eXeLearning opens from a container: everything under one folder, or one .elpx inside a ZIP (#91). */
const CONTAINED = ['edge/wrapped-in-folder', 'edge/nested-package'];
/** eXeLearning cannot import these (exelearning#2865); the optimizer keeps their content and validate reports them. */
const KEPT_THOUGH_BROKEN = ['invalid/missing-page-id'];
/** eXeLearning opens these, with something lost; the optimizer does not write a package it cannot read whole. */
const REFUSED_THOUGH_OPENED = ['invalid/corrupted-resource', 'invalid/encoding-mismatch'];
/** Every package eXeLearning opens and that is safe to read. */
const accepted = cases.filter((c) => c.expected.fingerprint && !REFUSED_THOUGH_OPENED.includes(c.id));
/** Not a usable package, one that is not safe to read, or a project of eXeLearning 2.x. */
const refused = cases.filter((c) => !accepted.includes(c) && !KEPT_THOUGH_BROKEN.includes(c.id));
/**
 * Leaves every file where it is and as many as there were, so the content must be identical. Audio is
 * off because WAV, AIFF and FLAC are converted to MP3, which renames them.
 */
const KEEP_FILES = ['--remove-unused', 'off', '--deduplicate', 'off', '--normalize-names', 'off', '--no-audio'];
/** Encoded once, in the "identical" test, where its size is also checked. */
const VIDEO = 'valid/video';

/** Corpus diagnostic codes and the optimizer's own for the same finding. */
const CODES: Record<string, string> = {
  MISSING_RESOURCE: 'missing-resource',
  DUPLICATE_RESOURCE: 'duplicate-content',
  CASE_COLLISION: 'zip-case-collision',
  MALFORMED_JSON_PROPERTIES: 'json-properties-malformed',
  ORPHAN_PAGE: 'ode-orphan-page',
  BROKEN_INTERNAL_LINK: 'broken-internal-link',
  DUPLICATE_ID: 'ode-duplicate-id',
  NO_PAGES: 'ode-missing-nav',
  MISSING_NAV_STRUCTURES: 'ode-missing-nav',
  MISSING_PAGE_ID: 'ode-structure',
  MISSING_BLOCK_PAGE_ID: 'ode-structure',
  MISSING_COMP_PAGE_ID: 'ode-structure',
  MISSING_BLOCK_ID: 'ode-structure',
  MISSING_COMP_BLOCK_ID: 'ode-structure',
  MISSING_IDEVICE_ID: 'ode-structure',
  MISSING_IDEVICE_TYPE: 'ode-structure',
  RESOURCE_TYPE_MISMATCH: 'extension-mismatch',
  INSECURE_REMOTE: 'external-reference',
  LOCAL_FILE_REFERENCE: 'root-relative-reference',
};
/** Corpus codes validate does not report: unused files are an optimize finding (inspect), not a defect; the rest it does not look for. */
const IGNORED_CODES = ['UNUSED_RESOURCE', 'EMPTY_RESOURCE', 'PAGE_CYCLE'];

/** `{{context_path}}/…` references in each iDevice, in document order. */
function referenceCounts(bytes: Uint8Array): number[] {
  return summarize(bytes).pages.flatMap((p) =>
    p.blocks.flatMap((b) => b.idevices.map((d) => `${d.html}\n${d.json}`.match(/\{\{context_path\}\}\//g)?.length ?? 0)),
  );
}

describe('the corpus as this suite reads it', () => {
  it('refuses only packages with an error, and the 2.x project', () => {
    expect(refused.filter((c) => c.category !== 'invalid').map((c) => c.id)).toEqual(['edge/legacy-elp']);
  });

  it('has every case this suite names', () => {
    const ids = new Set(cases.map((c) => c.id));
    expect([...CONTAINED, ...KEPT_THOUGH_BROKEN, ...REFUSED_THOUGH_OPENED, VIDEO].filter((id) => !ids.has(id))).toEqual([]);
  });

  it('maps or ignores every diagnostic code of the cases validate reads', () => {
    const codes = [...accepted, ...cases.filter((c) => KEPT_THOUGH_BROKEN.includes(c.id))].flatMap((c) => [...c.expected.errors, ...c.expected.warnings]);
    expect([...new Set(codes)].filter((code) => !(code in CODES) && !IGNORED_CODES.includes(code))).toEqual([]);
  });
});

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
    // The wasteful clip gets smaller, with the same content.
    if (c.id === VIDEO && video) expect(out.length).toBeLessThan(c.size * 0.8);
  });

  it.each(accepted.filter((c) => c.id !== VIDEO))('$id: the default options change at most where files live', async (c) => {
    const out = await optimize(c.file, outputPath(c.id, 'default'));
    const original = readCorpusFile(c.file);
    expect(fingerprint(stripResourcePaths(summarize(out)))).toBe(fingerprint(stripResourcePaths(summarize(original))));
    // Renaming, merging and removing files breaks no reference, and every iDevice keeps as many as it had.
    // ponytail: counts, not targets; which bytes each reference reaches is not checked, media are recompressed.
    expect(resourcesOf(out).missing).toEqual(c.expected.resources.missing);
    expect(referenceCounts(out)).toEqual(referenceCounts(original));
  });

  it.each(KEPT_THOUGH_BROKEN)('%s: optimized with its content kept', async (id) => {
    const c = cases.find((x) => x.id === id)!;
    const out = await optimize(c.file, outputPath(c.id, 'broken'), KEEP_FILES);
    expect(fingerprint(summarize(out))).toBe(fingerprint(summarize(readCorpusFile(c.file))));
  });
});

describe('a corpus file that is not a usable package', () => {
  it.each(refused)('$id is refused and nothing is written', async (c) => {
    const output = outputPath(c.id, 'refused');
    const r = await runCli(['optimize', corpusPath(c.file), '--output', output, '--json', '--quiet']);
    expect(r.code).toBe(EXIT.INVALID_INPUT);
    await expect(access(output)).rejects.toThrow();
  });
});

describe('a package inside a folder or inside a ZIP (#91)', () => {
  it.each(CONTAINED)('%s comes out as the plain package, with the same content', async (id) => {
    const c = cases.find((x) => x.id === id)!;
    const out = await optimize(c.file, outputPath(c.id, 'plain'), KEEP_FILES);
    const names = Object.keys(unzipSync(out));
    expect(names).toContain('content.xml');
    expect(names.filter((n) => n.endsWith('.elpx') || n.startsWith('my-course-main/'))).toEqual([]);
    expect(fingerprint(summarize(out))).toBe(c.expected.fingerprint);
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

  it('valid/internal-links: links to pages that exist are not reported', async () => {
    const c = cases.find((x) => x.id === 'valid/internal-links')!;
    expect((await diagnostics(c.file)).map((d) => d.code)).not.toContain('broken-internal-link');
  });

  const expected = [...accepted, ...cases.filter((c) => KEPT_THOUGH_BROKEN.includes(c.id))].flatMap((c) =>
    [...c.expected.errors, ...c.expected.warnings].filter((code) => code in CODES).map((code) => ({ id: c.id, file: c.file, code })),
  );
  it.each(expected)('$id reports $code', async ({ file, code }) => {
    expect((await diagnostics(file)).map((d) => d.code)).toContain(CODES[code]);
  });
});
