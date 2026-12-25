import { requireOptionalNativeModule } from "expo";
import { AppState } from "react-native";

import { beginForegroundHandoff } from "./foreground-handoff";
import { waitForActiveApp } from "./transferActivity";

interface TransferModule {
  beginFileTransfer?(): string;
  endFileTransfer(id: string): void;
}

const native = requireOptionalNativeModule<TransferModule>("T3NativeControls");

export function beginFileTransfer(): () => void {
  const id = native?.beginFileTransfer?.();
  const release = beginForegroundHandoff();
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    release();
    if (id !== undefined) native?.endFileTransfer(id);
  };
}

export async function withFileTransfer<T>(operation: () => Promise<T>): Promise<T> {
  const finish = beginFileTransfer();
  try {
    return await operation();
  } finally {
    finish();
  }
}

export function waitForTransferActivity(signal?: AbortSignal) {
  return waitForActiveApp(AppState, signal);
}
