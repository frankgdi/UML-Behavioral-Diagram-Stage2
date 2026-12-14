/** Unified Sequence Diagram workspace (Groups J&K latest ce23186 + Zoom/Fit + Smart Open). */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { makeWindowSpec, resolveWindowModel, restoreViewGeometry } from '../sequence/editor/windowView.js';
import { makeViewFile, makeViewUrl, newViewToken, readViewFile } from '../sequence/editor/portableView.js';
import { readProcessAlgebra } from '../conversion/source';
import { mountEditor } from '../sequence/editor/svgEditor.js';
import { computeInitialLayout } from '../sequence/layout/layoutEngine.js';
import {
  deleteSavedLayout,
  listSavedDiagramIds,
  loadLayout,
  loadOrComputeLayout,
  parseImportedJson,
  saveLayout,
  saveWindowView,
  loadWindowView,
  serializeLayout,
} from '../sequence/persistence/storage.js';
import { BUILTIN_DEMOS } from '../sequence/shared/demos.js';
import type {
  SequenceEditorHandle,
  SequenceLayoutModel,
  SequenceRawDiagram,
} from '../sequence/types';
import type { DiagramWorkspaceHandle } from '../shared/diagramContract';
import { downloadFile } from '../shared/download';
import { FileButton } from './FileButton';
import '../sequence/editor/editor.css';

export interface SequenceWorkspaceProps {
  isActive?: boolean;
}

export const SequenceWorkspace = forwardRef<DiagramWorkspaceHandle, SequenceWorkspaceProps>(
  function SequenceWorkspace({ isActive = true }, ref) {
    const canvasHostRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<SequenceEditorHandle | null>(null);
    const currentRawRef = useRef<SequenceRawDiagram | null>(null);
    const openedModelRef = useRef<SequenceLayoutModel | null>(null);
    const isActiveRef = useRef(isActive);
    isActiveRef.current = isActive;

    const [selectedPreset, setSelectedPreset] = useState(0);
    const [modelSummary, setModelSummary] = useState<SequenceLayoutModel | null>(null);
    const [zoomPercent, setZoomPercent] = useState(100);
    const [isDirty, setIsDirty] = useState(false);
    const [status, setStatus] = useState({ text: '載入循序圖範例中…', isError: false });
    const [savedModalOpen, setSavedModalOpen] = useState(false);
    const [savedIds, setSavedIds] = useState<string[]>([]);

    const ensureEditor = useCallback((model: SequenceLayoutModel) => {
      if (editorRef.current) {
        editorRef.current.setModel(model);
        setModelSummary(editorRef.current.getModel());
      } else if (canvasHostRef.current) {
        editorRef.current = mountEditor(canvasHostRef.current, model, {
          isActive: () => isActiveRef.current,
          onOpenFrame(handle, source) {
            try {
              const spec = makeWindowSpec(handle, source, source.navigationViewKey ?? '', {width: window.innerWidth, height: window.innerHeight});
              if (!spec) throw new Error('Interaction definition is unavailable.');
              const token = newViewToken();
              spec.key = JSON.stringify([spec.key, token]);
              const href = makeViewUrl(window.location.href, token, spec);
              // A blank window opened directly from the user gesture avoids opener access after navigation.
              const child = href.length < 1000000 ? window.open('about:blank', '_blank') : null;
              if (child) { child.opener = null; child.location.replace(href); }
              else {
                downloadFile(`${spec.targetDiagramId}-view.json`, JSON.stringify(makeViewFile(spec)), 'application/json');
                setStatus({text: 'Popup unavailable. Open the downloaded view using Smart Open in another window.', isError: false});
              }
            } catch (error) { setStatus({text: String(error), isError: true}); }
          },
          onScaleChange(nextScale) {
            setZoomPercent(Math.round(nextScale * 100));
          },
          onViewChange() {
            setIsDirty(true);
            setStatus({text: "Viewport modified — Save to Browser or Save JSON to keep this view.", isError: false});
          },
          onChange(nextModel) {
            setModelSummary(nextModel);
            setIsDirty(true);
            setStatus({ text: '有未儲存的修改（點擊 Save to Browser 儲存至瀏覽器，或 Ctrl+S 下載 JSON）', isError: false });
          },
        });
        setModelSummary(editorRef.current.getModel());
      }
    }, []);

    const openPresetByIndex = useCallback(
      (index: number) => {
        const preset = BUILTIN_DEMOS[index] ?? BUILTIN_DEMOS[0];
        const rawCopy = JSON.parse(JSON.stringify(preset.raw)) as SequenceRawDiagram;
        currentRawRef.current = rawCopy;

        const { model, source } = loadOrComputeLayout(rawCopy, computeInitialLayout);
        openedModelRef.current = JSON.parse(JSON.stringify(model)) as SequenceLayoutModel;
        setSelectedPreset(index);
        setModelSummary(model);
        setIsDirty(false);
        ensureEditor(model);

        if (source === 'saved') {
          const savedTime = model.savedAt ? ` (${new Date(model.savedAt).toLocaleTimeString()})` : '';
          setStatus({ text: `已還原儲存的版面「${model.diagramId}」${savedTime}`, isError: false });
        } else {
          const unwanted = model.layoutMeta?.cost?.unwantedLifelines;
          const info = unwanted !== undefined ? `，無關生命線：${unwanted}` : '';
          setStatus({
            text: `已完成自動排版「${model.diagramId}」（${model.layoutMeta?.orderingMethod ?? 'auto'}${info}）`,
            isError: false,
          });
        }
      },
      [ensureEditor],
    );

    const importJsonText = useCallback(
      (text: string, filename: string) => {
        try {
          const view = readViewFile(JSON.parse(text));
          const imported = view ? null : parseImportedJson(text, computeInitialLayout);
          const model = view ? {
            ...restoreViewGeometry(resolveWindowModel(view.spec), view.model ?? loadWindowView(view.spec.key)),
            navigationContext: view.spec.context, navigationViewKey: view.spec.key,
          } : imported!.model;
          const source = imported?.source ?? 'imported-layout';
          currentRawRef.current = null;
          openedModelRef.current = JSON.parse(JSON.stringify(model)) as SequenceLayoutModel;
          ensureEditor(model);
          setModelSummary(model);
          setIsDirty(true);
          const kindMsg =
            source === 'imported-layout'
              ? `已原樣匯入循序圖存檔「${model.diagramId}」（未重新排版）`
              : source === 'imported-pretty'
                ? `已透過 Pretty 轉接器匯入並排版「${model.diagramId}」(${filename})`
                : `已匯入原始循序圖「${model.diagramId}」並完成自動排版`;
          setStatus({ text: kindMsg, isError: false });
        } catch (err) {
          setStatus({
            text: `匯入失敗：${err instanceof Error ? err.message : String(err)}`,
            isError: true,
          });
        }
      },
      [ensureEditor],
    );

    useEffect(() => {
      openPresetByIndex(0);
      return () => {
        editorRef.current?.destroy();
        editorRef.current = null;
      };
    }, [openPresetByIndex]);

    useEffect(() => { if (!isActive) editorRef.current?.deactivate(); }, [isActive]);

    useImperativeHandle(
      ref,
      () => ({
        importJsonText,
        getProcessAlgebra() {
          const model = editorRef.current?.getModel();
          return model && !model.navigationContext ? readProcessAlgebra(model.title || model.diagramId, model.meta) : null;
        },
        fitToView() {
          editorRef.current?.fitToContainer();
        },
      }),
      [importJsonText],
    );

    const handleSaveBrowser = () => {
      if (!editorRef.current) return;
      const current = editorRef.current.getModel();
      let saved: SequenceLayoutModel;
      try { saved = current.navigationViewKey ? saveWindowView(current.navigationViewKey, current) : saveLayout(current); }
      catch {
        downloadFile(`${current.diagramId}-layout.json`, serializeLayout(current), 'application/json');
        setStatus({text: 'Browser storage unavailable; portable JSON backup downloaded.', isError: false});
        return;
      }
      openedModelRef.current = JSON.parse(JSON.stringify(saved)) as SequenceLayoutModel;
      setModelSummary(saved);
      setIsDirty(false);
      setStatus({
        text: `已儲存「${saved.diagramId}」至瀏覽器 (${saved.savedAt ? new Date(saved.savedAt).toLocaleTimeString() : 'just now'})`,
        isError: false,
      });
    };

    const handleOpenSavedDrawer = () => {
      setSavedIds(listSavedDiagramIds());
      setSavedModalOpen(true);
    };

    const handleLoadSavedId = (diagramId: string) => {
      const loaded = loadLayout(diagramId);
      if (!loaded) {
        setStatus({ text: `找不到已儲存的循序圖「${diagramId}」`, isError: true });
        return;
      }
      const presetIdx = BUILTIN_DEMOS.findIndex((d) => d.id === diagramId);
      currentRawRef.current = presetIdx >= 0 ? (JSON.parse(JSON.stringify(BUILTIN_DEMOS[presetIdx].raw)) as SequenceRawDiagram) : null;
      if (presetIdx >= 0) setSelectedPreset(presetIdx);
      openedModelRef.current = JSON.parse(JSON.stringify(loaded)) as SequenceLayoutModel;
      ensureEditor(loaded);
      setModelSummary(loaded);
      setIsDirty(false);
      setSavedModalOpen(false);
      setStatus({ text: `已從瀏覽器原樣還原「${diagramId}」（未重新排版）`, isError: false });
    };

    const handleDeleteSavedId = (diagramId: string) => {
      deleteSavedLayout(diagramId);
      setSavedIds(listSavedDiagramIds());
    };

    const handleResetLayout = () => {
      if (!editorRef.current) return;
      if (currentRawRef.current) {
        deleteSavedLayout(currentRawRef.current.diagramId);
        const fresh = computeInitialLayout(currentRawRef.current);
        editorRef.current.setModel(fresh);
        openedModelRef.current = JSON.parse(JSON.stringify(fresh)) as SequenceLayoutModel;
        setModelSummary(fresh);
        setIsDirty(false);
        setStatus({ text: `已重設「${fresh.diagramId}」為自動最佳排列`, isError: false });
      } else if (openedModelRef.current) {
        const reverted = JSON.parse(JSON.stringify(openedModelRef.current)) as SequenceLayoutModel;
        editorRef.current.setModel(reverted);
        setModelSummary(reverted);
        setIsDirty(false);
        setStatus({ text: `已還原為剛開啟時的版面「${reverted.diagramId}」`, isError: false });
      }
    };

    const handleExportJson = () => {
      if (!editorRef.current) return;
      const model = editorRef.current.getModel();
      const filename = `${model.diagramId || 'sequence-diagram'}-layout.json`;
      downloadFile(filename, serializeLayout(model), 'application/json');
      setStatus({ text: `已匯出 ${filename}`, isError: false });
    };

    const handleExportSvg = () => {
      if (!editorRef.current) return;
      const model = editorRef.current.getModel();
      const filename = `${model.diagramId || 'sequence-diagram'}.svg`;
      downloadFile(filename, editorRef.current.exportSvg(), 'image/svg+xml;charset=utf-8');
      setStatus({ text: `已匯出 ${filename}`, isError: false });
    };

    const handleImportFile = (file: File) => {
      file.text().then(
        (text) => importJsonText(text, file.name),
        (err: unknown) =>
          setStatus({
            text: `讀取檔案失敗：${err instanceof Error ? err.message : String(err)}`,
            isError: true,
          }),
      );
    };

    const handleZoomBy = (factor: number) => {
      if (!editorRef.current) return;
      editorRef.current.setScale(editorRef.current.getScale() * factor);
    };

    const cost = modelSummary?.layoutMeta?.cost;

    return (
      <div className="workspace sequence-workspace">
        <nav className="toolbar" aria-label="循序圖工具列">
          <div className="toolbar-group">
            <select
              aria-label="循序圖範例"
              value={selectedPreset}
              onChange={(event) => openPresetByIndex(Number(event.target.value))}
            >
              {BUILTIN_DEMOS.map((demo, idx) => (
                <option key={demo.id} value={idx}>
                  {demo.name}
                </option>
              ))}
            </select>
          </div>

          <div className="toolbar-group">
            <button
              type="button"
              className={isDirty ? 'btn-accent is-dirty' : 'btn-accent'}
              onClick={handleSaveBrowser}
              title="將目前循序圖排版儲存至瀏覽器 localStorage"
            >
              Save to Browser
            </button>
            <button type="button" onClick={handleOpenSavedDrawer} title="開啟瀏覽器中已儲存的循序圖">
              開啟瀏覽器存檔
            </button>
            <FileButton
              label="Open JSON"
              onFile={handleImportFile}
              title="開啟 Sequence LayoutModel、RawDiagram 或 Pretty Sequence JSON"
            />
            <button type="button" data-save-json onClick={handleExportJson} title="下載循序圖 JSON 存檔 (Ctrl+S)">
              Save JSON
            </button>
            <button type="button" onClick={handleExportSvg} title="匯出獨立 UML 2.5.1 SVG 圖片">
              Export SVG
            </button>
          </div>

          <div className="toolbar-group">
            <button type="button" onClick={handleResetLayout} title="重新計算生命線最佳排列">
              Auto Layout
            </button>
          </div>

          <div className="toolbar-group">
            <button type="button" disabled={Boolean(modelSummary?.navigationContext)} onClick={() => editorRef.current?.openAddLifeline()}>
              + Lifeline
            </button>
            <button type="button" disabled={Boolean(modelSummary?.navigationContext)} onClick={() => editorRef.current?.openAddMessage()}>
              + Message
            </button>
            <button type="button" disabled={Boolean(modelSummary?.navigationContext)} onClick={() => editorRef.current?.startDrawMode('alt')}>
              + Fragment
            </button>
            <button type="button" disabled={Boolean(modelSummary?.navigationContext)} onClick={() => editorRef.current?.startDrawMode('ref')}>
              + Ref
            </button>
          </div>

          <div className="toolbar-group">
            <button type="button" onClick={() => handleZoomBy(1 / 1.15)} title="縮小">
              −
            </button>
            <span className="zoom-badge" aria-label="循序圖縮放比例">
              {zoomPercent}%
            </span>
            <button type="button" onClick={() => handleZoomBy(1.15)} title="放大">
              +
            </button>
            <button type="button" onClick={() => editorRef.current?.fitToContainer()} title="縮放至符合視窗">
              Fit to View
            </button>
          </div>
        </nav>

        <main className="app-main">
          <section className="canvas-area sequence-canvas-area">
            <div ref={canvasHostRef} className="sequence-canvas-host" />
          </section>

          <div className="side-panel">
            {modelSummary?.navigationContext && <section className="panel-card">
              <h2>Interaction context</h2>
              <label><input type="checkbox" checked={modelSummary.navigation?.externalContext !== false}
                onChange={(event) => editorRef.current?.setExternalContext(event.target.checked)} /> Show External Context</label>
              {modelSummary.navigation?.externalContext !== false && <>
                <p>Referenced from: {modelSummary.navigationContext.parentTitle}</p>
                {modelSummary.navigationContext.fragment && <p>{modelSummary.navigationContext.fragment}</p>}
                {modelSummary.navigationContext.bindings.map(([child, parent], index) => <p key={index}>{child} → {parent}</p>)}
              </>}
            </section>}
            <section className="panel-card">
              <h2>循序圖資訊</h2>
              {modelSummary ? (
                <dl className="summary-list">
                  <div>
                    <dt>ID</dt>
                    <dd>{modelSummary.diagramId}</dd>
                  </div>
                  {modelSummary.title && (
                    <div>
                      <dt>標題</dt>
                      <dd>{modelSummary.title}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Lifelines</dt>
                    <dd>{modelSummary.lifelines.length}</dd>
                  </div>
                  <div>
                    <dt>Messages</dt>
                    <dd>{modelSummary.messages.length}</dd>
                  </div>
                  <div>
                    <dt>Fragments</dt>
                    <dd>{modelSummary.fragments.length}</dd>
                  </div>
                  <div>
                    <dt>Refs</dt>
                    <dd>{modelSummary.references?.length ?? 0}</dd>
                  </div>
                </dl>
              ) : (
                <p className="muted-note">尚無資料</p>
              )}
            </section>

            {cost && (
              <section className="panel-card">
                <h2>自動排列成本指標</h2>
                <dl className="summary-list">
                  <div>
                    <dt>最佳化方法</dt>
                    <dd>{modelSummary?.layoutMeta?.orderingMethod ?? 'auto'}</dd>
                  </div>
                  <div>
                    <dt>總成本 (Total)</dt>
                    <dd>{cost.total}</dd>
                  </div>
                  <div>
                    <dt>Fragment 總寬度</dt>
                    <dd>{cost.fragmentWidth}</dd>
                  </div>
                  <div>
                    <dt>Message 總跨度</dt>
                    <dd>{cost.messageLength}</dd>
                  </div>
                  <div>
                    <dt>無關生命線穿入</dt>
                    <dd>{cost.unwantedLifelines}</dd>
                  </div>
                </dl>
              </section>
            )}

            <section className="panel-card">
              <h2>操作說明</h2>
              <ul className="hint-list">
                <li>水平拖曳 <b>Lifeline</b> 可即時重排順序並自動調整 Fragment 寬度</li>
                <li>垂直拖曳 <b>Message</b> 可調整時間順序；雙擊可編輯名稱與 8 種 UML 箭頭</li>
                <li>拖曳 <b>Fragment</b> 五角形標籤移動位置、右下角縮放、拖曳虛線調整 Operand 位置</li>
                <li>Right-click frame boundary: Interaction Display. Focus canvas and press 1–3 for hierarchy depth; Ctrl+Plus/Minus for zoom.</li>
                <li>畫布空白處按<b>右鍵</b>可快速建立各式 Combined Fragment 或 Ref</li>
                <li>直接用<b>滑鼠滾輪</b>縮放（空白處拖曳可平移），或使用工具列按鈕與 <b>Fit to View</b></li>
              </ul>
            </section>
          </div>
        </main>

        <footer className="status-bar">
          <span role="status" className={status.isError ? 'error' : undefined}>
            {status.text}
          </span>
          <span className="mode-hint">
            拖曳生命線與訊息調整位置 · 雙擊元件編輯屬性 · 右鍵新增 Fragment · 支援 Pretty Sequence JSON 匯入
          </span>
        </footer>

        {savedModalOpen && (
          <div className="unified-modal-backdrop" role="dialog" aria-modal="true" aria-label="開啟已儲存的循序圖">
            <div className="unified-modal">
              <div className="unified-modal-head">
                <h3>開啟已儲存的循序圖（瀏覽器）</h3>
                <button type="button" onClick={() => setSavedModalOpen(false)}>
                  關閉
                </button>
              </div>
              {savedIds.length === 0 ? (
                <p className="muted-note">尚未儲存任何循序圖排版。請先點擊「Save to Browser」。</p>
              ) : (
                <ul className="saved-items-list">
                  {savedIds.map((id) => (
                    <li key={id}>
                      <strong>{id}</strong>
                      <div className="saved-actions">
                        <button type="button" onClick={() => handleLoadSavedId(id)}>
                          開啟
                        </button>
                        <button type="button" onClick={() => handleDeleteSavedId(id)}>
                          刪除
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
