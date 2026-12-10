import Link from 'next/link';
import { devPagesEnabled } from './dev/dev-pages';

/** Phase 3A placeholder entry. The playable battle UI (Gameplay UX V2.1) arrives in Phase 3B. */
export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-3xl font-bold">紙上談兵 Paper Tactics</h1>
      <p className="mt-4 text-ink-2">
        Phase 3A：本機對局 Runtime 已完成；正式對戰畫面將於 Phase 3B 依 Gameplay UX V2.1 實作。
      </p>
      {devPagesEnabled() ? (
        <p className="mt-6">
          <Link className="text-own underline" href="/dev/runtime">
            開發用：Runtime Debug Page
          </Link>
        </p>
      ) : null}
    </main>
  );
}
