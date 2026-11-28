import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Practice Finance',
  description: 'Billing, collections, bank reconciliation and cash flow for a CA practice',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
