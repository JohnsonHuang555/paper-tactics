import { decideV2 } from '../../../game/v2/ai/decision';
import type { V2AiRequest } from '../runtime/v2-ai-runner';

const scope = self as unknown as {
  onmessage: (e: MessageEvent<V2AiRequest>) => void;
  postMessage(data: unknown): void;
};
scope.onmessage = ({ data }) => {
  scope.postMessage(decideV2(data.view, data.budget));
};
