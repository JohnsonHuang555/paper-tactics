import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { devPagesEnabled } from './dev-pages';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function DevLayout({ children }: { readonly children: ReactNode }) {
  if (!devPagesEnabled()) notFound();
  return children;
}
