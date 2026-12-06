import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // El indicador flotante de desarrollo tapa texto en la demo grabada.
  devIndicators: false,
  // El lint del monorepo (eslint.config.js en la raíz) ya cubre apps/web.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
