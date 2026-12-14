import Link from 'next/link';
import { BUILD_LABEL, BUILD_NOTE, BUILD_VERSION } from '../features/match/ui/model/build-info';
import '../features/match/ui/game.css';

export default function Home() {
  return (
    <main className="pt landscape title-screen">
      <h1>
        紙上談兵<small>PAPER TACTICS</small>
      </h1>
      <nav aria-label="主選單">
        <Link href="/play?mode=ai" data-entry="ai">
          單人對戰
        </Link>
        <Link href="/play?mode=hotseat" data-entry="hotseat">
          本機雙人
        </Link>
        <div>
          <Link href="/rules" data-entry="rules">
            遊戲規則
          </Link>
          <Link href="/settings" data-entry="settings">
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
