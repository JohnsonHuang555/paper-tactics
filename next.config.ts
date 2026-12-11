import type { NextConfig } from 'next';

/**
 * Phase 3A web app. The engine (src/game) is plain TypeScript compiled by Next; the app
 * typechecks with tsconfig.web.json so the engine / tooling tsconfig.json stays DOM-free.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  typescript: { tsconfigPath: 'tsconfig.web.json' },
  poweredByHeader: false,
  // Do not let `next dev` write AGENTS.md / upgrade notes into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
