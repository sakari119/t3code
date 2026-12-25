// Android supplies the native transfer service and waits for a visible activity before a handoff.
export function beginFileTransfer(): () => void {
  return () => {};
}

export function withFileTransfer<T>(operation: () => Promise<T>): Promise<T> {
  return operation();
}

export async function waitForTransferActivity(signal?: AbortSignal): Promise<boolean> {
  return !signal?.aborted;
}
