'use client';
/**
 * Phase 3D: player-facing recovery screen for an unexpected error (no stack trace or
 * developer message is shown; the error is still logged to the console for bug reports).
 */
import Link from 'next/link';
import { useEffect } from 'react';
import '../features/match/ui/game.css';

export default function ErrorPage({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="pt">
      <main className="page" data-error-page>
        <h1 className="brand">
          紙上談兵
          <small>PAPER TACTICS</small>
        </h1>
        <h2>畫面發生錯誤</h2>
        <p className="muted">很抱歉，遊戲遇到未預期的問題。可以重試，或返回首頁重新開始對局。</p>
        {error.digest !== undefined ? (
          <p className="small muted">錯誤代碼：{error.digest}</p>
        ) : null}
        <div className="recover">
          <button type="button" className="btn btn-primary" data-act="retry" onClick={reset}>
            重試
          </button>
          <Link className="btn" href="/" data-act="home">
            返回首頁
          </Link>
        </div>
      </main>
    </div>
  );
}
