import Link from 'next/link';
import { CARD_CATALOG_V2 as cards } from '../../../game/v2/config/catalog';
import { CARD_IDS_V2 } from '../../../game/v2/config/card-ids';
import { V2_BALANCED } from '../../../game/v2/config/decks';
import { effects, category } from '../../../features/match/ui/v2/cards';
import '../../../features/match/ui/game.css';

export default async function RulesV2({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const war = (await searchParams)['theme'] === 'sengoku';

  return (
    <main className={war ? 'pt landscape field-guide' : 'pt'} data-theme={war ? 'sengoku' : 'ink'}>
      <article className="page">
        <Link href={war ? '/?theme=sengoku' : '/'}>← 紙上談兵</Link>
        <h1 className="brand">
          卡牌戰 <small>V2.0 · 試玩規則</small>
        </h1>
        <section className="panel" style={{ marginBlock: 22 }}>
          <h2>擊倒敵帥，或進入敵方本陣</h2>
          <p>
            秘密佈陣限 60 秒。主帥必須在底排，起始位置是固定本陣。軍備 20 點，含主帥最多 7
            枚，同兵種最多 4 枚。
          </p>
          <p>
            起手 5 張，每次己方回合開始抽 1 張，超過 8 張會燒牌。每回合 AP 補滿，上限從 1
            逐回合增加到 10，剩餘 AP
            不保留。先選手牌，再點亮起的棋子或格子，確認出牌。同一棋子可再次行動。
          </p>
          <h2>兵種與相剋</h2>
          <p>
            王走八方一格，攻擊八鄰。步走十字一格，馬沿十字直走一至兩格，兩者攻擊十字相鄰。弓走斜角一格，攻擊橫向與縱向距離合計
            2 至 3 格的目標。不可穿越棋子，騎兵進入敵方控制區會停下。
          </p>
          <p>
            基本傷害 1。弓剋步、步剋馬、馬剋弓，剋制多 1 傷害。護盾取較大值，持有方下回合開始消失。
          </p>
          <h2>回合限制</h2>
          <p>
            偵察選牌共用回合時間，超時自選第一張有效牌並結束回合。連續 3
            次無操作超時判負。只剩主帥後，第 5 個後續己方回合結束判負，初始僅主帥者豁免。連續 20
            回合無 HP 損失或達 60 回合和局。
          </p>
        </section>
        <h2>均衡牌組 · 30 張</h2>
        {CARD_IDS_V2.map((id) => {
          const n = V2_BALANCED.cards[id];
          return n ? (
            <p key={id} style={{ borderBottom: '1px solid var(--line)', paddingBlock: 10 }}>
              <strong>
                {cards[id].name} × {n}
              </strong>
              {category[cards[id].category]} · {cards[id].ap} AP
              <br />
              {effects[id]}
            </p>
          ) : null;
        })}
      </article>
    </main>
  );
}
