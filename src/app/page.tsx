import Link from 'next/link';
import { BUILD_LABEL, BUILD_NOTE, BUILD_VERSION } from '../features/match/ui/model/build-info';
import '../features/match/ui/game.css';

/** Player entry (Phase 3B §6). Online and ranked play are not available yet. */
export default function Home() {
  return (
    <div className="pt">
      <main className="page">
        <h1 className="brand">
          紙上談兵
          <small>PAPER TACTICS</small>
        </h1>
        <p className="muted" style={{ marginTop: 14 }}>
          7×7 棋盤上的回合制兵棋：秘密佈陣、卡牌戰術、斬首或攻陷本陣。
        </p>
        <nav className="menu" aria-label="主選單">
          <Link className="menu-item" href="/play?mode=ai" data-entry="ai">
            單人對戰 <small>對戰 AI · 可選 v2.0 卡牌戰</small>
          </Link>
          <Link className="menu-item" href="/play?mode=hotseat" data-entry="hotseat">
            本機雙人 <small>同一台裝置輪流</small>
          </Link>
          <Link className="menu-item" href="/rules" data-entry="rules">
            遊戲規則 <small>兵種與卡牌</small>
          </Link>
          <Link className="menu-item" href="/settings" data-entry="settings">
            設定 <small>預設規則、時間、動態</small>
          </Link>
          <span className="menu-item off" aria-disabled="true">
            線上對戰 <small>尚未開放</small>
          </span>
          <span className="menu-item off" aria-disabled="true">
            積分賽 <small>尚未開放</small>
          </span>
        </nav>
        <p className="small muted build-info" data-build>
          {BUILD_LABEL} v{BUILD_VERSION}・{BUILD_NOTE}
        </p>
      </main>
    </div>
  );
}
