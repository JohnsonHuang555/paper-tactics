/**
 * Failure reproduction (Phase 1D.2 §32). A case file written for every failed
 * case contains the COMPLETE match input (ruleset reference with patches and
 * hash, both strategy configs, seeds, safety limits) — no global state is
 * needed. The case is re-run with replay recording and compared to the
 * recorded status / digest.
 */
import { dirname, join } from 'node:path';
import { serializeReplay } from '../../src/game/replay/replay';
import { batchContext, matchConfigForCase } from '../../src/game/simulator/batch';
import {
  runHeadlessMatch,
  type MatchSimulationResult,
  type SimulationMatchConfig,
} from '../../src/game/simulator/match-runner';
import { resolveRuleset, type RulesetPatch } from '../../src/game/simulator/rulesets';
import { loadExperiment } from './batch-runner';
import { artifactFileName, readJson, writeAtomic } from './io';

export interface CaseFile {
  readonly kind: 'paper-tactics-simulation-case';
  readonly caseId: string;
  readonly ruleset: {
    readonly id: string;
    readonly hash: string;
    readonly patches: readonly RulesetPatch[];
  };
  readonly matchConfig: SimulationMatchConfig;
  readonly expected: { readonly status: string; readonly digest: string } | null;
}

export interface ReproduceOutcome {
  readonly result: MatchSimulationResult;
  readonly sameDigest: boolean | null;
  readonly replayPath: string | null;
}

export function reproduceCaseFile(path: string, outDir: string = dirname(path)): ReproduceOutcome {
  const c = readJson(path) as Partial<CaseFile> as CaseFile;
  if ((c.kind as string | undefined) !== 'paper-tactics-simulation-case')
    throw new Error(`${path} is not a simulation case file`);
  const rs = resolveRuleset({ id: c.ruleset.id, patches: c.ruleset.patches });
  if (!rs.ok) throw new Error(`ruleset: ${rs.issues.join('; ')}`);
  if (rs.ruleset.hash !== c.ruleset.hash)
    throw new Error('ruleset content hash differs from the case file');
  const out = runHeadlessMatch({ ...c.matchConfig, recordReplay: true }, rs.ruleset.rules);
  let replayPath: string | null = null;
  if (out.replay !== null) {
    replayPath = join(outDir, artifactFileName(c.caseId, '.reproduced.replay.json'));
    writeAtomic(replayPath, serializeReplay(out.replay));
  }
  return {
    result: out.result,
    sameDigest: c.expected === null ? null : out.result.digest === c.expected.digest,
    replayPath,
  };
}

/** Build a case file for ANY manifest case (not only failures). */
export function caseFileFor(
  configPath: string,
  selector: { index?: number; caseId?: string },
): CaseFile {
  const { parsed, manifest } = loadExperiment({ configPath });
  const c =
    selector.caseId !== undefined
      ? manifest.cases.find((x) => x.caseId === selector.caseId)
      : manifest.cases[selector.index ?? -1];
  if (c === undefined) throw new Error('no such case in the manifest');
  const rs = parsed.rulesets.find((r) => r.id === c.rulesetId);
  if (rs === undefined) throw new Error('unknown ruleset');
  return {
    kind: 'paper-tactics-simulation-case',
    caseId: c.caseId,
    ruleset: { id: rs.id, hash: rs.hash, patches: rs.patches },
    matchConfig: matchConfigForCase(batchContext(parsed, manifest), c, true),
    expected: null,
  };
}
