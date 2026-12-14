import type { SequenceLayoutModel, SequenceRawDiagram } from '../types';

export declare const STORAGE_PREFIX: string;
export declare function isValidLayoutModel(data: unknown): data is SequenceLayoutModel;
export declare function isRawDiagram(data: unknown): data is SequenceRawDiagram;
export declare function saveLayout(model: SequenceLayoutModel, storage?: Storage): SequenceLayoutModel;
export declare function loadLayout(diagramId: string, storage?: Storage): SequenceLayoutModel | null;
export declare function deleteSavedLayout(diagramId: string, storage?: Storage): void;
export declare function listSavedDiagramIds(storage?: Storage): string[];
export declare function loadOrComputeLayout(
  rawDiagram: SequenceRawDiagram,
  computeFn: (raw: SequenceRawDiagram) => SequenceLayoutModel,
  storage?: Storage,
): { model: SequenceLayoutModel; source: 'saved' | 'computed' };
export declare function serializeLayout(model: SequenceLayoutModel): string;
export declare function parseImportedJson(
  jsonText: string,
  computeFn: (raw: SequenceRawDiagram) => SequenceLayoutModel,
): { model: SequenceLayoutModel; source: 'imported-layout' | 'imported-raw' | 'imported-pretty' };

export function saveWindowView(key: string, model: SequenceLayoutModel, storage?: Storage): SequenceLayoutModel;
export function loadWindowView(key: string, storage?: Storage): SequenceLayoutModel | null;
