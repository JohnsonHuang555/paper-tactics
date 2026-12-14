import Link from 'next/link';
import '../features/match/ui/game.css';
export default function Home() {
  return (
    <main className="pt landscape title-screen" data-theme="chibi">
      <h1>
        紙上談兵<small>貓賀與狗賀</small>
      </h1>
      <div className="duo" aria-hidden="true" />
      <nav aria-label="主選單">
        <Link href="/play?mode=ai" data-entry="ai">
          單人對戰
        </Link>
        <Link href="/play?mode=hotseat" data-entry="hotseat">
          本機雙人
        </Link>
        <div>
          <Link href="/rules/v2" data-entry="rules">
            遊戲規則
          </Link>
          <Link href="/settings" data-entry="settings">
            設定
          </Link>
        </div>
      </nav>
    </main>
  );
}
