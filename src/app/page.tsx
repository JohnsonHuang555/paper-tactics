import Link from 'next/link';
import { BUILD_LABEL, BUILD_NOTE, BUILD_VERSION } from '../features/match/ui/model/build-info';
import '../features/match/ui/game.css';

export default async function Home({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const war = (await searchParams)['theme'] === 'sengoku';
  const suffix = war ? '&theme=sengoku' : '';

  return (
    <main className="pt landscape title-screen" data-theme={war ? 'sengoku' : 'ink'}>
      <Link className="edition" href={war ? '/' : '/?theme=sengoku'}>
        {war ? '切換水墨版' : '切換戰國版'}
      </Link>
      <h1>
        {war && <span className="crest">戰國篇</span>}
        紙上談兵<small>PAPER TACTICS</small>
      </h1>
      <nav aria-label="主選單">
        <Link href={'/play?mode=ai' + suffix} data-entry="ai">
          單人對戰
        </Link>
        <Link href={'/play?mode=hotseat' + suffix} data-entry="hotseat">
          本機雙人
        </Link>
        <div>
          <Link href={war ? '/rules/v2?theme=sengoku' : '/rules'} data-entry="rules">
            遊戲規則
          </Link>
          <Link href={war ? '/settings?theme=sengoku' : '/settings'} data-entry="settings">
            設定
          </Link>
        </div>
      </nav>
      <footer data-build>
        {BUILD_LABEL} v{BUILD_VERSION}・{BUILD_NOTE}
      </footer>
    </main>
  );
}
