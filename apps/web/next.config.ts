import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // El lint del monorepo (eslint.config.js en la raíz) ya cubre apps/web.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
