import { deepStrictEqual, equal } from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, unzipSync } from 'fflate';

const cli = 'dist/cli/elpx-optimizer.mjs';
const corpus = 'node_modules/elpx-test-corpus/corpus/valid';
const dir = mkdtempSync(join(tmpdir(), 'elpx-bench-'));
const output = join(dir, 'out.elpx');
const modes = new Map([
  ['node', ['node', cli]],
  ['bun', ['bun', cli]],
]);
for (const path of process.argv.slice(2)) modes.set(path, path.endsWith('.mjs') ? ['bun', path] : [path]);

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

function bench(name: string, args: string[], media = false) {
  const commands = [...modes].filter(([, cmd]) => !media || cmd.length === 2);
  const samples = new Map(commands.map(([key]) => [key, [] as number[][]]));
  let expected: unknown;
  for (let round = 0; round <= 5; round++) {
    commands.push(commands.shift()!);
    for (const [key, cmd] of commands) {
      const start = performance.now();
      const result = Bun.spawnSync([...cmd, ...args], { maxBuffer: 64 * 1024 * 1024 });
      const ms = performance.now() - start;
      equal(result.exitCode, 0, key + ' ' + name + ' ' + result.stderr.toString());
      const value = args.includes('--json') ? JSON.parse(result.stdout.toString()) : result.stdout.toString();
      if (!media || args.includes('--dry-run')) {
        expected ??= value;
        deepStrictEqual(value, expected);
      } else {
        equal(value.output.size, statSync(output).size);
        for (const check of value.validations) equal(check.ok, true);
      }
      const usage = result.resourceUsage;
      if (round) samples.get(key)!.push([ms, Number(usage.cpuTime.total) / 1000, usage.maxRSS, value.output?.size ?? 0]);
    }
  }
  for (const [key, rows] of samples) {
    const [wall, cpu, rss, size] = rows[0]!.map((_, i) => median(rows.map((row) => row[i]!)));
    console.log(
      [name, key, wall!, median(rows.map((row) => Math.abs(row[0]! - wall!))), cpu!, rss!, 1000 / wall!, size!]
        .map((x) => (typeof x === 'number' ? +x.toFixed(2) : x))
        .join('\t'),
    );
  }
}

try {
  console.log('case\tmode\tms\tMAD\tCPU_ms\tmaxRSS\truns/s\toutput_B');
  bench('version', ['--version']);
  bench('help', ['--help']);
  const small = corpus + '/minimal.elpx';
  const large = corpus + '/seeded-large.elpx';
  const many = join(dir, 'many.elpx');
  const files = unzipSync(await Bun.file(small).bytes());
  for (let i = 0; i < 2000; i++) files['content/resources/' + i + '.bin'] = new Uint8Array([i % 100]);
  await Bun.write(many, zipSync(files, { level: 0 }));
  for (const input of [small, large, many, 'test/fixtures/upstream/un-contenido-de-ejemplo-para-probar-estilos-y-catalogacion.elpx']) {
    bench(input.split('/').pop()!, ['inspect', input, '--json']);
  }
  bench('plan', ['optimize', large, '--dry-run', '--json'], true);
  for (const file of ['elpx/efficient', 'elpx/course-video', 'elpx/audio-course', 'upstream/pdf-noext-iframe']) {
    bench(file, ['optimize', 'test/fixtures/' + file + '.elpx', '--output', output, '--overwrite', '--json'], true);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
