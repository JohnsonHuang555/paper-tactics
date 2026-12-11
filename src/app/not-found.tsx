import Link from 'next/link';
import '../features/match/ui/game.css';

export const metadata = { title: '找不到頁面・紙上談兵' };

/** Phase 3D: unknown URLs (and /dev/* in production) show a player-facing page. */
export default function NotFound() {
  return (
    <div className="pt">
      <main className="page" data-not-found>
        <h1 className="brand">
          紙上談兵
          <small>PAPER TACTICS</small>
        </h1>
        <h2>找不到這個頁面</h2>
        <p className="muted">網址可能有誤，或此功能尚未開放。</p>
        <div className="recover">
          <Link className="btn btn-primary" href="/" data-act="home">
            返回首頁
          </Link>
        </div>
      </main>
    </div>
  );
}
