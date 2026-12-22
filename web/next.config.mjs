/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export: Express serves web/out, so the client, /api and /ws share one origin.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
