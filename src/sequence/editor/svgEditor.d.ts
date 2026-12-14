import type { SequenceEditorHandle, SequenceLayoutModel } from '../types';

export interface MountSequenceEditorOptions {
  onOpenFrame?: (handle: import("./windowView.js").FrameHandle, model: SequenceLayoutModel) => void;
  onViewChange?: () => void;
  onChange?: (model: SequenceLayoutModel) => void;
  isActive?: () => boolean;
  onScaleChange?: (scale: number) => void;
}

export declare function mountEditor(
  containerEl: HTMLElement,
  initialModel: SequenceLayoutModel,
  options?: MountSequenceEditorOptions,
): SequenceEditorHandle;
