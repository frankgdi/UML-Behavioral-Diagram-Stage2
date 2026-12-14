import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readConversionPreview } from './conversion/preview';
import { readViewUrl } from './sequence/editor/portableView.js';
import type { DiagramConversion } from './conversion/convertDiagram';
import './index.css';

let childPreview: DiagramConversion | null = null;
let invalidChild = false;
try {
  const child = readViewUrl(window.location.hash);
  if (child) childPreview = { kind: 'sequence', name: child.spec.targetDiagramId, file: JSON.stringify(child) };
} catch { invalidChild = true; }
const preview = childPreview ?? readConversionPreview(window);
const expiredPreview = new URLSearchParams(window.location.search).has('converted') && !preview;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {invalidChild ? <p role="alert">Invalid sequence interaction view. Open it again from the parent diagram.</p> : expiredPreview
      ? <p role="alert">轉換結果已失效。請回原視窗重新轉換。</p>
      : <App preview={preview} />}
  </StrictMode>,
);
