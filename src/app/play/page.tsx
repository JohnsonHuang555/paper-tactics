import { isDevScenarioId } from '../../features/match/runtime/dev-scenarios';
import { MatchApp } from '../../features/match/ui/match-app';
import { devPagesEnabled } from '../dev/dev-pages';
import '../../features/match/ui/game.css';

export const metadata = { title: '對戰・紙上談兵' };

/** Player match: /play?mode=ai (default) | hotseat. `scenario` is honoured only with dev pages on. */
export default async function PlayPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const mode = sp['mode'] === 'hotseat' ? 'HOT_SEAT' : 'PLAYER_VS_AI';
  const scenario = sp['scenario'];
  const devScenario = devPagesEnabled() && isDevScenarioId(scenario) ? scenario : null;
  const sengoku = sp['theme'] === 'sengoku' && devScenario === null;
  return (
    <MatchApp
      sengoku={sengoku}
      key={`${sengoku ? 'war' : 'ink'}:${mode}:${devScenario ?? ''}`}
      mode={mode}
      devScenario={devScenario}
    />
  );
}
