/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  compress: true,
  poweredByHeader: false,
  experimental: {
    serverComponentsExternalPackages: ['docx', 'xlsx', 'jszip', 'pptxgenjs', 'sharp'],
    optimizePackageImports: ['lucide-react', 'react-markdown', 'remark-gfm'],
  },
  webpack: (config) => {
    config.watchOptions = {
      ...config.watchOptions,
      ignored: [
        '**/node_modules/**',
        '**/.git/**',
        '**/workbuddy-sync/**',
        '**/data/**',
      ],
    };
    return config;
  },
};

export default nextConfig;
