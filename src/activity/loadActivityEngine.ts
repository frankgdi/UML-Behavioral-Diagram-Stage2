/**
 * Sequential singleton script loader for Groups Q&T's Activity Diagram engine
 * (PrettyAD renderer + Sugiyama swimlane layout + scoped mountActivityEditor).
 */

export interface ActivityEditorOptions {
  isActive?: () => boolean;
}

export interface ActivityEditorInstance {
  render: () => void;
  fit: () => void;
  resume: () => void;
  importJsonText: (text: string, filename: string) => boolean;
  destroy: () => void;
}

declare global {
  interface Window {
    mountActivityEditor?: (rootEl: HTMLElement, options?: ActivityEditorOptions) => ActivityEditorInstance;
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
  'activity-lib/hierarchy-samples.js',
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
    script.onerror = () => reject(new Error(`Failed to load Activity script: ${src}`));
    document.head.appendChild(script);
  });
}

export function loadActivityEngine(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.mountActivityEditor === 'function') {
    return Promise.resolve();
  }
  if (!loadPromise) {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
    loadPromise = SCRIPT_ORDER.reduce<Promise<void>>(
      (chain, relPath) => chain.then(() => appendScript(`${base}${relPath}`)),
      Promise.resolve(),
    ).catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}
