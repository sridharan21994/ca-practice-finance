/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdfjs-dist and @react-pdf/renderer are Node-only and must not be bundled for the edge.
  serverExternalPackages: ['pdfjs-dist', '@react-pdf/renderer', 'exceljs'],
  // The invoice PDF route reads its fonts from disk at runtime.
  outputFileTracingIncludes: { '/api/invoices/[id]/pdf': ['./public/fonts/**'], '/api/receipts/[id]/pdf': ['./public/fonts/**'] },
  experimental: {
    serverActions: { bodySizeLimit: '15mb' },
  },
};

export default nextConfig;
