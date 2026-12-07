/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  experimental: {
    serverComponentsExternalPackages: ['docx', 'xlsx', 'jszip', 'pptxgenjs'],
  },
  webpack: (config) => {
    config.watchOptions = {
      ...config.watchOptions,
      ignored: [
        '**/node_modules/**',
        '**/.git/**',
        '**/workbuddy-sync/**',
      ],
    };
    return config;
  },
};

export default nextConfig;
