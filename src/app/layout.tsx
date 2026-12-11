import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: '紙上談兵 Paper Tactics',
  description: '紙上談兵 Paper Tactics — 回合制兵棋',
};

export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' } as const;

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
