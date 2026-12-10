import { readFileSync } from 'node:fs';
import { policyMetrics } from './src/game/simulator/statistics/engagement-summary';
const load = (p: string) => readFileSync(`reports/1d3a-baseline/${p}/results.partial.jsonl`,'utf8').trim().split('\n').map((l)=>JSON.parse(l)).sort((a,b)=>a.index-b.index);
const fmt=(o:any)=>JSON.stringify(o,(k,v)=>typeof v==='number'&&!Number.isInteger(v)?+v.toFixed(3):v);
for (const p of ['pilot-a-formation-144','pilot-b-strategy-84']) {
  const L = load(p); const m = JSON.parse(readFileSync(`reports/1d3a-baseline/${p}/manifest.json`,'utf8'));
  console.log('==',p, fmt(policyMetrics(L.map(x=>x.result))));
  // per-seat engagement aggregated by formation (A) / strategy (B)
  const by = new Map<string, any>();
  for (const {index, result:r} of L) { if (r.status!=='COMPLETED') continue; const c=m.cases[index];
    for (const s of [0,1]) { const k = p.startsWith('pilot-a') ? c.seats[s].formation : c.seats[s].strategyProfile; const e=r.engagement.seats[s]; const o=by.get(k)??{turns:0,legalAtkTurns:0,unused:0,dmg:0,ap:0,moves:0,mca:0,rev:0,kingThr:0,baseThr:0,dmgTurns:0,attacks:0,shieldOnly:0};
      o.turns+=e.ownTurns;o.legalAtkTurns+=e.turnsWithLegalAttack;o.unused+=e.turnsWithLegalAttackNoAttack;o.dmg+=e.hpDamage;o.ap+=e.apSpent;o.moves+=e.moves;o.mca+=e.movesCreatingAttack;o.rev+=e.moveReversals;o.kingThr+=e.kingThreatTurns;o.baseThr+=e.ownBaseThreatTurns;o.dmgTurns+=e.damageTurns;o.attacks+=e.attacks;o.shieldOnly+=e.shieldOnlyHits; by.set(k,o);} }
  for (const [k,o] of [...by].sort()) console.log(k, `legalAtkTurns ${(o.legalAtkTurns/o.turns).toFixed(2)} unusedWhenLegal ${(o.unused/Math.max(1,o.legalAtkTurns)).toFixed(2)} dmg/AP ${(o.dmg/o.ap).toFixed(3)} dmgTurns ${(o.dmgTurns/o.turns).toFixed(2)} atk/turn ${(o.attacks/o.turns).toFixed(2)} shieldOnly ${o.shieldOnly}/${o.attacks} moveCreatesAtk ${(o.mca/o.moves).toFixed(2)} reversal ${(o.rev/o.moves).toFixed(2)} kingThr ${(o.kingThr/o.turns).toFixed(2)}`);
  if (p.startsWith('pilot-a')) { const pair=new Map<string,{n:number,d:number,np:number,tl:number}>(); for (const {index,result:r} of L){const c=m.cases[index]; const k=[c.seats[0].formation,c.seats[1].formation].sort().join(' vs '); const o=pair.get(k)??{n:0,d:0,np:0,tl:0}; o.n++; if(r.result?.kind==='DRAW'){o.d++; if(r.result.reason==='DRAW_NO_PROGRESS')o.np++; else o.tl++;} pair.set(k,o);} console.log('pairs with ≥3/4 draws:', [...pair].filter(([,o])=>o.d>=3).map(([k,o])=>`${k} ${o.d}/${o.n} (NP ${o.np}, TL ${o.tl})`).join('; ')); }
}
