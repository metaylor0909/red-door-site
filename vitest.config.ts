import { fileURLToPath } from 'node:url';
import { getViteConfig } from 'astro/config';

const stub = (name: string) => fileURLToPath(new URL(`./tests/support/${name}`, import.meta.url));

// Runs with a bare Astro config (configFile: false): the real one loads the
// Cloudflare adapter and Sanity, which would reach the live D1 database.
export default getViteConfig(
  {
    resolve: { alias: { 'cloudflare:workers': stub('cloudflare-workers.ts'), 'sanity:client': stub('sanity-client.ts') } },
    // The first render of the report page also compiles it, which is slow.
    test: { include: ['tests/**/*.test.ts'], environment: 'node', restoreMocks: true, testTimeout: 30_000 },
  } as Parameters<typeof getViteConfig>[0],
  { configFile: false }
);
