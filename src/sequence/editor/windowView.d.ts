import type { SequenceLayoutModel, SequenceNavigationContext } from '../types';
export interface FrameHandle { kind: 'ref' | 'fragment'; target: SequenceLayoutModel | null; model: SequenceLayoutModel; frame: Record<string, unknown>; path: unknown[]; }
export interface WindowSpec { key: string; source: SequenceLayoutModel; targetDiagramId: string; focus: unknown; context: SequenceNavigationContext; }
export function makeWindowSpec(handle: FrameHandle, source: SequenceLayoutModel, parentKey: string, size: {width: number; height: number}): WindowSpec | null;
export function resolveWindowModel(spec: WindowSpec): SequenceLayoutModel;
export function restoreViewGeometry(base: SequenceLayoutModel, saved: SequenceLayoutModel | null): SequenceLayoutModel;
