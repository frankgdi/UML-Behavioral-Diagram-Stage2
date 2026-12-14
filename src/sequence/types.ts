import type { ProcessAlgebraMeta } from '../shared/diagramContract';

export interface SequenceLifeline {
  id: string;
  label?: string;
  role?: string;
  x: number;
}

export interface SequenceMessage {
  id: string;
  interaction: string;
  label?: string;
  sender: string;
  receiver: string;
  type?: string;
  guard?: string;
  y: number;
}

export interface SequenceFragmentOperand {
  guard?: string;
  messageIds?: string[];
  dividerY?: number;
}

export interface SequenceFragment {
  id: string;
  parentId?: string | null;
  parentFragmentId?: string | null;
  type: string;
  origin?: string;
  label?: string;
  guard?: string;
  headerNote?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  messageIds?: string[];
  interactions?: string[];
  lifelineIds?: string[];
  operands?: SequenceFragmentOperand[];
  dividers?: number[];
}

export interface SequenceLayoutCost {
  total: number;
  fragmentWidth: number;
  messageLength: number;
  unwantedLifelines: number;
}

export interface SequenceNavigation {
  frames: Record<string, string>;
  depth: 1 | 2 | 3 | null;
  viewport: { zoom: number; panX: number; panY: number };
  externalContext: boolean;
  localLayouts: Record<string, SequenceLayoutModel>;
}
export interface SequenceNavigationContext {
  parentTitle: string;
  fragment: string | null;
  bindings: Array<[string, string]>;
}
export interface SequenceLayoutModel {
  navigation?: SequenceNavigation;
  interactionDefinitions?: Record<string, SequenceRawDiagram | SequenceLayoutModel>;
  navigationContext?: SequenceNavigationContext;
  navigationViewKey?: string;
  format?: string;
  version?: number;
  diagramId: string;
  title?: string;
  showFrame?: boolean;
  savedAt?: string;
  imported?: boolean;
  meta?: ProcessAlgebraMeta;
  lifelines: SequenceLifeline[];
  messages: SequenceMessage[];
  fragments: SequenceFragment[];
  references?: Array<Record<string, unknown>>;
  activations?: Array<Record<string, unknown>>;
  notes?: Array<Record<string, unknown>>;
  layoutMeta?: {
    orderingMethod?: string;
    cost?: SequenceLayoutCost;
  };
}

export interface SequenceRawDiagram {
  interactionDefinitions?: Record<string, SequenceRawDiagram | SequenceLayoutModel>;
  diagramId: string;
  title?: string;
  meta?: ProcessAlgebraMeta;
  lifelines: Array<string | { id: string; label?: string; role?: string }>;
  messages: Array<Record<string, unknown>>;
  fragments?: Array<Record<string, unknown>>;
  references?: Array<Record<string, unknown>>;
  activations?: Array<Record<string, unknown>>;
  notes?: Array<Record<string, unknown>>;
}

export interface SequenceDemoPreset {
  id: string;
  name: string;
  raw: SequenceRawDiagram;
}

export interface SequenceEditorHandle {
  setExternalContext: (visible: boolean) => void;
  getModel: () => SequenceLayoutModel;
  setModel: (nextModel: SequenceLayoutModel) => void;
  exportSvg: () => string;
  deactivate: () => void;
  getScale: () => number;
  setScale: (scale: number) => number;
  fitToContainer: () => number;
  openAddLifeline: () => void;
  openAddMessage: () => void;
  startDrawMode: (type: string) => void;
  destroy: () => void;
}
