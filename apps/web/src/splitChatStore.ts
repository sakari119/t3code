import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

export const useSplitChatStore = create<{
  companion: ScopedThreadRef | null;
  open: (threadRef: ScopedThreadRef) => void;
  close: () => void;
}>((set) => ({
  companion: null,
  open: (companion) => set({ companion }),
  close: () => set({ companion: null }),
}));
