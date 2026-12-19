# Bun 1.5 AOT and CLI performance

Keep the Node npm bundle and Bun JIT Alpine image. Retain the shared XML optimization.
Offer AOT only for local experiments. The portable probes fail the CLI capability checks.
The in-place build keeps the original module paths and uses the build host's Bun for qpdf.
It requires the original checkout, installed dependencies and Bun at its original path.
Rebuild after moving or updating any of them. No release artifact changes.

## Where the time goes

The bundle contains the portable TypeScript core. It streams ZIP entries, checks CRCs, parses
XML and embedded formats, resolves references and verifies duplicate candidates by hashing
and byte comparison. Optimization writes a temporary archive and analyzes it again before
commit. Native file reads, sharp/libvips, FFmpeg and ffprobe processes and the isolated qpdf
WASM process have separate costs. Compiling the caller cannot compile those codecs.

On an Apple M5 (macOS 26.4 arm64), a Bun 1.5.0 CPU profile of the original
`seeded-large.elpx` inspection attributed 45.5% of samples to `lineAt`. Each field counted
newlines from the start of content.xml. A second profile attributed 2.7% to the same function. The scanner now caches one line number per 4,096 UTF-16 code units
during a scan. Each full block is indexed once and a lookup revisits at most 4,095 units.
This also handles properties visited after later components, without indexing every newline.
The browser uses the same scanner. No changes to parsing, hashing, media policy or validation.

## Reproduce

Use Node 22 on PATH, Bun 1.5.0, FFmpeg and ffprobe. The lockfile already pins
[elpx-test-corpus](https://github.com/ateeducacion/elpx-test-corpus) v0.2.4 (AGPL).
The mixed course comes from the [upstream fixtures](../../test/fixtures/upstream/PROVENANCE.md).

```sh
bun install --frozen-lockfile
bun run benchmark
bun run build:cli:aot
dist/cli/elpx-aot doctor --json
bun scripts/benchmark.ts dist/cli/elpx-aot
bun --cpu-prof-md dist/cli/elpx-optimizer.mjs inspect node_modules/elpx-test-corpus/corpus/valid/seeded-large.elpx --json >/dev/null

# Probe executables only. Run from the checkout.
set -- --external sharp --external @jsquash/oxipng dist/cli/elpx-optimizer.mjs
bun build --compile "$@" --outfile dist/cli/standalone
bun build --compile --bytecode "$@" --outfile dist/cli/bytecode
bun compile --explain --aot-allow-code-from-disk "$@" --outfile dist/cli/aot
dist/cli/aot doctor --json
bun scripts/benchmark.ts dist/cli/standalone dist/cli/bytecode dist/cli/aot
```

For a paired comparison, copy the CLI bundle built at 33e03a7 to `dist/cli/before.mjs`
beside the current runner and pass that path as another benchmark argument.

## Measurements

One warmup, then five fresh processes per case and mode in rotating order. Median wall
time includes startup and JSON output. MAD is median absolute deviation. CPU and peak RSS
come from Bun's child resource usage, not a breakdown by codec. Compare within each run.
The harness checks help, version, inspection and dry-run equality. It checks validation,
output size against the report, diagnostics and operation outcomes by ID for real writes.
Only modes passing doctor participate in optimization. The CI trial also checked for changes
to tracked fixtures.

### Executable probes

[Ubuntu 24.04 x64, 4 vCPUs, Xeon Platinum 8573C](https://github.com/ateeducacion/elpx-optimizer/actions/runs/50548740563),
Bun 1.5.0, Node 22.23.5, FFmpeg 6.1.1. Same optimized bundle for all five modes.
Times in ms. CPU and RSS refer to seeded-large inspection. Build times are single observations
after bundling. The 2,000 unused resources repeat 100 payloads. The upstream course is 2.1 MiB.

| Mode         | Version | Help | Minimal | Seeded large ± MAD | 2,000 files | Upstream | CPU ms | RSS MiB | Build s | Binary MB |
| ------------ | ------: | ---: | ------: | -----------------: | ----------: | -------: | -----: | ------: | ------: | --------: |
| Node         |      83 |   80 |     105 |            465 ± 1 |         370 |      747 |    923 |     138 |       — |         — |
| Bun JIT      |      47 |   49 |      79 |            305 ± 2 |         312 |      565 |    655 |     126 |       — |         — |
| Conventional |      45 |   48 |      75 |            306 ± 4 |         304 |      490 |    645 |     125 |    0.09 |     161.9 |
| Bytecode     |      22 |   22 |      35 |           273 ± 14 |         248 |      469 |    633 |     126 |    0.39 |     165.5 |
| AOT          |      10 |   11 |      15 |            142 ± 3 |         214 |      316 |    159 |     101 |    2.44 |      84.7 |

AOT saved 37 ms on version and 249 ms on upstream inspection versus JIT. Startup alone
does not explain the latter. Sparse indexing alone cut JIT seeded inspection from 1,755 to
305 ms (83%, 0.57 to 3.27 runs/s) and dry-run from 1,896 to 453 ms (76%). Peak RSS rose
from 113 to 126 MiB on seeded inspection. The upstream JIT result barely moved (567 to
565 ms). Video changed from 1,268 to 1,276 ms, within the 15 ms baseline MAD.

### Local build with media support

Bun [interprets WASM loaded at a dynamic path](https://bun.com/docs/compiler/compatibility#webassembly).
That made the initial in-place executable slow on 163 PNGs. The AOT-only entry now uses
`import source` to compile the WASM and initialize the same OxiPNG module used by the
adapter. Its pinned `initSync` reuses the instance. Check this behavior on codec upgrades.
The [initial Linux trial](https://github.com/ateeducacion/elpx-optimizer/actions/runs/50549206378)
on a 4-vCPU EPYC 9V74 measured 37.23 s for AOT versus 1.55 s for JIT on images.
On the M5, median elapsed time on the image case fell from 37.30 s to 1.82 s in separate
five-run trials after a warmup. Local load varied. The second trial ran the binary alone.
All six outputs including warmup matched the original archive hash. Passing `--asset` or
a constant path alone still took over 40 s in individual exploratory runs.

[Final trial on Ubuntu 24.04 x64, 4 vCPUs, AMD EPYC 7763](https://github.com/ateeducacion/elpx-optimizer/actions/runs/50549936524).
Bun 1.5.0, Node 22.23.5 and FFmpeg 6.1.1. Median times in ms. Previous JIT uses
the original scanner. The other three modes share the revised scanner. All modes
produced the same output sizes. The image case checks the no-improvement path.

| Workload        | Previous JIT |  JIT | Node 22 | Local AOT ± MAD | AOT vs JIT (time) | Output bytes |
| --------------- | -----------: | ---: | ------: | --------------: | ----------------: | -----------: |
| Version         |           49 |   51 |      86 |          16 ± 1 |              -69% |            — |
| Help            |           47 |   49 |      85 |          16 ± 0 |              -67% |            — |
| Minimal         |           82 |   87 |     117 |          20 ± 1 |              -77% |            — |
| Large XML       |         2000 |  340 |     516 |         164 ± 4 |              -52% |            — |
| 2,000 files     |          322 |  310 |     419 |         244 ± 2 |              -21% |            — |
| Upstream        |          598 |  594 |     809 |         378 ± 2 |              -36% |            — |
| Dry run         |         2180 |  495 |     740 |         310 ± 2 |              -37% |            — |
| 163 PNGs        |         5075 | 1682 |    2139 |        1322 ± 6 |              -21% |       117861 |
| 100-page PDF    |          921 |  925 |    1298 |         831 ± 3 |              -10% |        65338 |
| Efficient media |          476 |  477 |     610 |         353 ± 2 |              -26% |       113331 |
| Video course    |         1249 | 1266 |    1427 |        1044 ± 1 |              -18% |       976538 |
| Audio course    |          932 |  939 |    1104 |         816 ± 2 |              -13% |       354208 |
| Embedded PDF    |          589 |  588 |     844 |         388 ± 3 |              -34% |      1126652 |

On large XML, JIT to local AOT went from 683 to 182 CPU ms, 124 to 102 MiB peak RSS
and 2.94 to 6.08 inspections/s. On images RSS went from 204 to 166 MiB.
The 85.5 MB executable took 2.94 s to build including bundling. Video time includes
FFmpeg, probes, images and validation. Its 18% reduction applies to this mixed course,
not to the video encoder itself.

## Distribution checks

[Bun 1.5](https://bun.com/blog/bun-v1.5) distinguishes [bundling and compilation](https://bun.com/docs/compiler).
The production bundle is JavaScript. Bun JIT compiles hot paths at runtime.
`--compile` embeds the runtime and JS, and `--bytecode` also caches bytecode.
[Native AOT](https://bun.com/docs/compiler/aot) uses `bun compile` or `bun build --compile --aot`.
It builds on the target platform. [Type and shape information](https://bun.com/bun-aot-how)
can affect code generation. On the original JS bundle, `--explain` reported 95 loop warnings.
Its first suggestion pointed at error handling, outside the measured bottleneck.

| Platform                 | Observed behavior                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS arm64              | All probes passed version, help and inspection. Only AOT with disk loading found sharp and OxiPNG in the checkout. All served HTTP 200 with explicit `serve --root dist/web`. Only bytecode located the web build automatically. |
| Alpine arm64             | With Bun removed, both compiled images could run FFmpeg/ffprobe but failed sharp and PDF checks.                                                                                                                                 |
| Ubuntu x64               | Conventional and bytecode lacked sharp. Portable AOT loaded sharp and OxiPNG. All three failed qpdf. In-place passed doctor.                                                                                                     |
| Alpine amd64             | Production Docker CI only.                                                                                                                                                                                                       |
| macOS Intel, Windows x64 | Untested.                                                                                                                                                                                                                        |

For the portable probes, the virtual bundle path breaks relative lookup of `qpdf-runner.mjs`. In the macOS bytecode
trial the file was found, but `process.execPath` launched the CLI again, which rejected the
runner path as an unknown command. The child exited without further recursion. Shipping
would require a separate runner strategy, native modules for the target, OxiPNG and qpdf WASM
assets, external FFmpeg/ffprobe and the static build for serve. The optional host-local build uses
`--compile-in-place` and substitutes the absolute Bun executable at build time for the two
qpdf calls. It served the web build from another working directory on macOS, matched missing
input behavior, returned 130 on cancellation without writing an output, and optimized and
validated the video course.

Docker Desktop arm64 image sizes from `docker image inspect` (bytes, one build each)

| Runtime                 |     Bytes | Result                                                                 |
| ----------------------- | --------: | ---------------------------------------------------------------------- |
| Production Bun Alpine   | 420580869 | Video course optimized to 974925 bytes                                 |
| Conventional executable | 412199252 | Incomplete                                                             |
| AOT executable          | 321408696 | Incomplete                                                             |
| In-place AOT with Bun   | 539096147 | Passed doctor and produced the same video course SHA-256 as production |

The two probes without a separate Bun installation compiled the production bundle inside the original image, then copied the
executable and /app into Alpine 3.23 with ffmpeg and libstdc++, non-root /work and a
version health check. Base layers and packages differ. The apparent 24% AOT size saving
does not represent a working replacement. Adding in-place AOT to the working production image increased size by 28%. Keep the existing multi-architecture release.
