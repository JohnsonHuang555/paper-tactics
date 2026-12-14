import '../../features/match/ui/game.css';
import { SettingsScreen } from '../../features/match/ui/settings-screen';

export const metadata = { title: '設定・紙上談兵' };

export default async function SettingsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const war = (await searchParams)['theme'] === 'sengoku';

  return <SettingsScreen sengoku={war} />;
}
