import Link from 'next/link';
import {
  CARD_ORDER,
  CARDS,
  UNIT_ATTACK,
  UNIT_COUNTER,
  UNIT_GLYPH,
  UNIT_NAME,
  UNIT_ROLE,
  unitMoveText,
} from '../../features/match/ui/model/text';
import '../../features/match/ui/game.css';

export const metadata = { title: '遊戲規則・紙上談兵' };

const UNITS = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'] as const;

/** Player-facing rules summary (copy from the V2.1 texts; the engine is the authority). */
export default function RulesPage() {
  return (
    <div className="pt">
      <main className="page">
        <Link href="/" className="btn btn-sm btn-ghost">
          ← 首頁
        </Link>
        <h1 className="brand" style={{ fontSize: 30, marginTop: 16 }}>
          遊戲規則
        </h1>
        <section className="panel" style={{ marginTop: 16 }}>
          <h2 style={{ marginTop: 0 }}>勝負</h2>
          <ul>
            <li>斬首：敵方主帥 HP 歸零。</li>
            <li>攻陷本陣：己方棋子以合法移動進入敵方本陣（主帥開局所在格）。</li>
            <li>孤王：只剩主帥的一方開始倒數，己方回合用完仍未翻盤即判負（v1.3 起）。</li>
            <li>無進展或達回合上限為和局；投降立即判負。</li>
          </ul>
          <h2>回合</h2>
          <ul>
            <li>
              每回合 2 AP（先手第 1 回合 1 AP）。基本移動、基本攻擊與出牌消耗 AP；AP
              用完不會自動結束回合。
            </li>
            <li>手牌上限 6；回合結束時超過上限須棄牌。</li>
            <li>萬箭齊發、鐵騎衝鋒可 0 AP 戰術轉換：先抽 1 張再棄此卡，每回合限一次。</li>
          </ul>
        </section>
        <section className="panel" style={{ marginTop: 16, overflowX: 'auto' }}>
          <h2 style={{ marginTop: 0 }}>兵種</h2>
          <table className="rules">
            <thead>
              <tr>
                <th>兵種</th>
                <th>移動（v1.4 試玩版）</th>
                <th>攻擊</th>
                <th>相剋</th>
              </tr>
            </thead>
            <tbody>
              {UNITS.map((u) => (
                <tr key={u}>
                  <td>
                    <b>
                      {UNIT_GLYPH[u]} {UNIT_NAME[u]}
                    </b>
                    <br />
                    <span className="small muted">{UNIT_ROLE[u]}</span>
                  </td>
                  <td>{unitMoveText(u, 2)}</td>
                  <td>{UNIT_ATTACK[u]}</td>
                  <td>{UNIT_COUNTER[u]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">v1.3 正式版：騎兵基本移動 1 格。</p>
        </section>
        <section className="panel" style={{ marginTop: 16, overflowX: 'auto' }}>
          <h2 style={{ marginTop: 0 }}>卡牌（30 張、10 種）</h2>
          <table className="rules">
            <thead>
              <tr>
                <th>卡牌</th>
                <th>AP</th>
                <th>效果</th>
              </tr>
            </thead>
            <tbody>
              {CARD_ORDER.map((id) => {
                const c = CARDS[id];
                return (
                  <tr key={id}>
                    <td>
                      <b>{c.name}</b>
                      <br />
                      <span className="small muted">
                        {c.type}・{c.count} 張
                      </span>
                    </td>
                    <td>{c.ap}</td>
                    <td>
                      {c.exclusive}
                      {c.second !== null ? (
                        <>
                          <br />
                          <span className="small muted">
                            {c.second.label}（{c.second.ap} AP）：{c.second.text}
                          </span>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
}
