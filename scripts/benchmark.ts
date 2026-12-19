import { deepStrictEqual, equal } from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OptimizationReport } from '../src/core/report/report.ts';
import { buildElpx } from '../test/helpers/core-kit.ts';
import { craftPdf } from '../test/helpers/pdf-craft.ts';

const cli = 'dist/cli/elpx-optimizer.mjs';
const corpus = 'node_modules/elpx-test-corpus/corpus/valid';
const dir = mkdtempSync(join(tmpdir(), 'elpx-bench-'));
const output = join(dir, 'out.elpx');
const modes = new Map([
  ['node', ['node', cli]],
  ['bun', ['bun', cli]],
]);
for (const path of process.argv.slice(2)) modes.set(path, path.endsWith('.mjs') ? ['bun', path] : [path]);

const capable = [...modes].filter(([key, cmd]) => {
  const ok = Bun.spawnSync([...cmd, 'doctor', '--json'], { timeout: 60_000 }).exitCode === 0;
  if (!ok) console.error(`${key} failed doctor, skipping optimization cases`);
  return ok;
});

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

function bench(name: string, args: string[]) {
  const commands = args[0] === 'optimize' ? [...capable] : [...modes];
  if (!commands.length) return;
  const samples = new Map(commands.map(([key]) => [key, { wall: [] as number[], cpu: [] as number[], rss: [] as number[], sizes: [] as number[] }]));
  let expected: unknown;
  for (let round = 0; round <= 5; round++) {
    commands.push(commands.shift()!);
    for (const [key, cmd] of commands) {
      const start = performance.now();
      const result = Bun.spawnSync([...cmd, ...args], { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
      const ms = performance.now() - start;
      equal(result.exitCode, 0, key + ' ' + name + ' ' + result.stderr.toString());
      const value = args.includes('--json') ? JSON.parse(result.stdout.toString()) : result.stdout.toString();
      let comparable: unknown = value;
      if (value.schema === 'elpx-optimizer/report') {
        const report: OptimizationReport = value;
        equal(report.output?.size, statSync(output).size);
        for (const check of report.validations) equal(check.ok, true);
        // Parallel image jobs finish in different orders.
        const operations = report.operations.map(({ id, op, path, status }) => ({ id, op, path, status }));
        operations.sort((a, b) => a.id.localeCompare(b.id));
        comparable = [report.input, report.status, operations, report.diagnostics];
      }
      expected ??= comparable;
      deepStrictEqual(comparable, expected);
      if (!round) continue;
      const sample = samples.get(key)!;
      sample.wall.push(ms);
      sample.cpu.push(Number(result.resourceUsage.cpuTime.total) / 1000);
      sample.rss.push(result.resourceUsage.maxRSS);
      sample.sizes.push(value.output?.size ?? 0);
    }
  }
  for (const [key, sample] of samples) {
    const wall = median(sample.wall);
    const mad = median(sample.wall.map((ms) => Math.abs(ms - wall)));
    const metrics = [wall, mad, median(sample.cpu), median(sample.rss), 1000 / wall, median(sample.sizes)];
    console.log([name, key, ...metrics.map((n) => +n.toFixed(2))].join('\t'));
  }
}

try {
  console.log('case\tmode\tms\tMAD\tCPU_ms\tmaxRSS\truns/s\toutput_B');
  bench('version', ['--version']);
  bench('help', ['--help']);
  const small = corpus + '/minimal.elpx';
  const large = corpus + '/seeded-large.elpx';
  const many = join(dir, 'many.elpx');
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < 2000; i++) files['content/resources/' + i + '.bin'] = new Uint8Array([i % 100]);
  await Bun.write(many, buildElpx({ files }));
  for (const input of [small, large, many, 'test/fixtures/upstream/un-contenido-de-ejemplo-para-probar-estilos-y-catalogacion.elpx']) {
    bench(input.split('/').pop()!, ['inspect', input, '--json']);
  }
  bench('plan', ['optimize', large, '--dry-run', '--json']);
  const pdf = join(dir, 'pdf.elpx');
  await Bun.write(
    pdf,
    buildElpx({
      components: [{ html: '<a href="{{context_path}}/content/resources/book.pdf">Book</a>' }],
      files: { 'content/resources/book.pdf': craftPdf({ pages: 100, image: { width: 1024, height: 768 } }) },
    }),
  );
  for (const input of [large, pdf]) bench(input === pdf ? 'pdf' : 'images', ['optimize', input, '--output', output, '--overwrite', '--json']);
  for (const file of ['elpx/efficient', 'elpx/course-video', 'elpx/audio-course', 'upstream/pdf-noext-iframe']) {
    bench(file, ['optimize', 'test/fixtures/' + file + '.elpx', '--output', output, '--overwrite', '--json']);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
