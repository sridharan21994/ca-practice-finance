/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdfjs-dist and @react-pdf/renderer are Node-only and must not be bundled for the edge.
  serverExternalPackages: ['pdfjs-dist', '@react-pdf/renderer', 'exceljs'],
  experimental: {
    serverActions: { bodySizeLimit: '15mb' },
  },
};

export default nextConfig;
