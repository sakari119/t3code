import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopedThreadKey } from "../../lib/scopedEntities";

export function requestJumpFromReportLink(path: string): string {
  const match = /^\/?threads\/([^/?#]+)\/([^/?#]+)\?jumpItemId=([^&#]+)$/.exec(path);
  if (!match?.[1] || !match[2] || !match[3]) return path;
  try {
    const environmentId = EnvironmentId.make(decodeURIComponent(match[1]));
    const threadId = ThreadId.make(decodeURIComponent(match[2]));
    const itemId = MessageId.make(decodeURIComponent(match[3]));
    requestThreadMessageJump(scopedThreadKey(environmentId, threadId), itemId);
    return `/threads/${match[1]}/${match[2]}`;
  } catch {
    return path;
  }
}
