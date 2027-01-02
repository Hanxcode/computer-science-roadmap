import { performance } from 'node:perf_hooks';
import { CANDIDATES } from './candidate-registry.mjs';

const [candidate, fixturesJson] = process.argv.slice(2);
const fixtures = JSON.parse(fixturesJson);
const descriptor = CANDIDATES.find((item) => item.id === candidate);
if (!descriptor) throw new Error(`Unknown PDF proof candidate: ${candidate}`);

const startedAt = performance.now();
const module = await import(`./candidates/${descriptor.module}`);
const result = await module[descriptor.runner](fixtures);
const elapsedMs = performance.now() - startedAt;
const usage = process.resourceUsage();
const memory = process.memoryUsage();

process.stdout.write(
  JSON.stringify({
    result,
    metrics: {
      elapsedMs,
      maxRssKb: usage.maxRSS,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal,
    },
  }),
);
