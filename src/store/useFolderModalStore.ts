import { create } from "zustand";
import type { VideoSummary } from "../types/video";

interface FolderModalState {
  addTarget: VideoSummary | null;
  openAddToFolder: (video: VideoSummary) => void;
  closeAddToFolder: () => void;
}

export const useFolderModalStore = create<FolderModalState>((set) => ({
  addTarget: null,
  openAddToFolder: (video) => set({ addTarget: video }),
  closeAddToFolder: () => set({ addTarget: null }),
}));
