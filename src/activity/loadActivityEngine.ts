import * as layoutCore from '../shared/layout/core.js';

/**
 * Sequential singleton script loader for Groups Q&T's Activity Diagram engine
 * (PrettyAD renderer + Sugiyama swimlane layout + scoped mountActivityEditor).
 */

import { publishActivityHierarchyBridge } from '../shared/hierarchy/adapters/activity/bridge';
import { shareActivityNodeEdit } from '../shared/interaction/diagrams';
import type { ActivityInteractionEditRequest } from '../ui/useInteractionEditors';
import { installActivityParser } from './processAlgebra';
import type { saveActivity, restoreActivity, freshActivity } from './semanticPersistence';
import type { editActivityProperty } from './semanticGuiEditing';
import type {
  ActivityProjection, ActivityProjectionEngine, drawSemanticActivity, generateActivityProjection, verifyActivityPreview,
} from './semanticIntegration';
import type { Working } from '../shared/namedViews/types';

type ActivityView = Extract<Working, { kind: 'activity' }>;

export interface ActivityEditorOptions {
  frame?: ReturnType<typeof import('../shared/namedViews/framing').createCanvasFraming>;
  onNewDocument?: () => void;
  isActive?: () => boolean;
  /** Edit a node in the shared interaction editor (Task 4); adds "Edit Interaction" to the node panel. */
  editInteraction?: (request: ActivityInteractionEditRequest) => void;
  semantic?: {
    shared?: () => { library:import('../shared/libraries/model').Library; onChange:(library:import('../shared/libraries/model').Library)=>void } | null;
    resolveActivityReferences?:typeof import('./sharedSync').resolveActivityReferences;
    refreshActivityReferences?:typeof import('./sharedSync').refreshActivityReferences;
    projectInput?:typeof import('./sharedSync').projectInput;
    proposeReferences?:typeof import('./sharedSync').proposeReferences;
    contextIdentity?:typeof import('./semanticDocument').contextIdentity;
    generate: typeof generateActivityProjection;
    draw: typeof drawSemanticActivity;
    verifyPreview: typeof verifyActivityPreview;
    save: typeof saveActivity;
    restore: typeof restoreActivity;
    fresh: typeof freshActivity;
    editProperty: typeof editActivityProperty;
    partitionExample: typeof import('./partitionExample').partitionExample;
    objectExample: typeof import('./partitionExample').objectExample;
    editPartitions: typeof import('./semanticPartitions').editPartitions;
    changePartition: typeof import('./semanticPartitions').changePartition;
    structuralParts: () => ReturnType<typeof import('./partitionExample').structuralParts> | null;
    renamePart: (id:string, from:string, name:string) => void;
    dataExample: typeof import('./dataExample').dataExample;
    selectionBehavior: typeof import('./semanticSelection').selectionBehavior;
    actions: typeof import('./semanticActions').actions;
    parameterExample: typeof import('./dataExample').parameterExample;
    editData: typeof import('./semanticData').editData;
    startLocalData: typeof import('./semanticData').startLocalData;
    normalizeTransformationSnapshot: typeof import('./semanticTransformation').normalizeTransformationSnapshot;
    editBranches: typeof import('./semanticBranches').editBranches;
  };
}

export interface ActivityEditorInstance {
  captureEditorState(): () => void;
  readView(): { x: number; y: number; k: number; hierarchy: import('../shared/namedViews/types').Display['activity'] };
  restoreView(work: ActivityView): void;
  markProjectSaved?: () => void;
  exportProjectSnapshot: () => Record<string, unknown>;
  prepareProjectSnapshot: (snapshot: Record<string, unknown>) => (work?: ActivityView) => void;
  refreshLibrary?: () => void;
  refreshPartitionTargets?: () => void;
  render: () => void;
  fit: () => void;
  importJsonText: (text: string, filename: string, projection?: ActivityProjection) => boolean;
  getProcessAlgebra: () => { name: string; meta: unknown; hasNativeObjectFlows: boolean } | null;
  destroy: () => void;
}

declare global {
  // Task 4: lets public/activity-lib/model.js share node edits through the common interaction model.
  var UMLInteraction: { shareActivityNodeEdit: typeof shareActivityNodeEdit } | undefined;
  interface Window {
    UMLLayoutCore?: typeof layoutCore;
    mountActivityEditor?: (rootEl: HTMLElement, options?: ActivityEditorOptions) => ActivityEditorInstance;
    PrettyAD?: Parameters<typeof installActivityParser>[0]['PrettyAD'];
    ActivityUML?: ActivityProjectionEngine;
  }
}

const SCRIPT_ORDER = [
  'activity-lib/pad/text.js',
  'activity-lib/pad/parser.js',
  'activity-lib/pad/symbols.js',
  'activity-lib/pad/model.js',
  'activity-lib/pad/geometry.js',
  'activity-lib/pad/builder.js',
  'activity-lib/pad/layout.js',
  'activity-lib/pad/renderer.js',
  'activity-lib/pad/api.js',
  'activity-lib/pad/examples.js',
  'activity-lib/layout-engine.js',
  'activity-lib/uml-bridge.js',
  'activity-lib/model.js',
  'activity-lib/samples.js',
  'activity-lib/storage.js',
  'activity-lib/hierarchy.js',
  'activity-lib/navigation.js',
  'activity-lib/hierarchy-ui.js',
  'activity-lib/editor.js',
] as const;

let loadPromise: Promise<void> | null = null;

function appendScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-activity-src="${src}"]`);
    if (existing?.dataset.loaded === '1') {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.activitySrc = src;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('Failed to load Activity script: ' + src));
    };
    document.head.appendChild(script);
  });
}

export function loadActivityEngine(): Promise<void> {
  // Task 4: installed on every call (before the early return), so it is present whenever the engine is.
  globalThis.UMLInteraction = { shareActivityNodeEdit };
  if (typeof window !== 'undefined') {
    window.UMLLayoutCore = layoutCore;
    installActivityParser(window);
    publishActivityHierarchyBridge(window);
    if (typeof window.mountActivityEditor === 'function') return Promise.resolve();
  }
  if (!loadPromise) {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
    loadPromise = SCRIPT_ORDER.reduce<Promise<void>>(
      (chain, relPath) => chain.then(() => appendScript(`${base}${relPath}`)),
      Promise.resolve(),
    ).then(() => {
      if (typeof window.mountActivityEditor !== 'function') {
        document.querySelector('script[data-activity-src$="activity-lib/editor.js"]')?.remove();
        throw Error('Activity editor entry point was not registered.');
      }
    }).catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}
