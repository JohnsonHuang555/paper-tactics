'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { savedClan } from './progress';

export function Entry({ mode }: { mode: 'ai' | 'hotseat' }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const check = () => {
      setSaved(!!savedClan(mode === 'ai' ? 'PLAYER_VS_AI' : 'HOT_SEAT'));
    };
    check();
    window.addEventListener('pageshow', check);
    return () => {
      window.removeEventListener('pageshow', check);
    };
  }, [mode]);
  return (
    <Link href={'/play?mode=' + mode} data-entry={mode}>
      {saved ? '繼續 · ' : ''}
      {mode === 'ai' ? '單人對戰' : '本機雙人'}
    </Link>
  );
}
