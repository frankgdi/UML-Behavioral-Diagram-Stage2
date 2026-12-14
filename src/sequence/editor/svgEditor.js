import {
  addFragmentInteraction,
  addLifeline,
  addMessage,
  addReference,
  cloneModel,
  createCombinedFragment,
  createUserFragment,
  deleteLifeline,
  deleteMessage,
  deleteReference,
  deleteUserFragment,
  moveFragment,
  moveFragmentDivider,
  moveLifeline,
  moveMessage,
  moveNote,
  moveReference,
  removeFragmentInteraction,
  resizeFragment,
  resizeReference,
  updateFragment,
  updateLifeline,
  updateMessage,
  updateReference,
} from "./editorState.js";
import {
  createContextMenu,
  createElementModal,
  createInteractionModal,
} from "./interactionModal.js";
import {
  renderModelToSvgString,
  renderSequenceModel,
} from "../renderer/sequenceSvgRenderer.js";
import { SVG_NS, createSvgElement } from "../renderer/umlPrimitives.js";
import { prepareNavigation, changeMode, changeDepth, frameCommands } from './hierarchyState.js';
import { boundaryDistance, viewportTransform, zoomAt } from './viewport.js';

/**
 * Mounts the integrated interactive UML 2.5.1 Sequence Diagram editor inside `containerEl`.
 *
 * Uses one single LayoutModel and one unified UML 2.5.1 SVG renderer so that all
 * professionally rendered lifelines, 8 UML message arrow types, activation bars,
 * combined fragments (with pentagon tabs, operand dividers, and guards), and
 * interaction references remain fully interactive.
 *
 * @param {HTMLElement} containerEl
 * @param {object} initialModel - LayoutModel matching web/shared/DATA_MODEL.md
 * @param {object} [options]
 * @param {(model: object) => void} [options.onChange]
 */
export function mountEditor(containerEl, initialModel, options = {}) {
  const onChange = typeof options.onChange === "function" ? options.onChange : () => {};
  const onViewChange = options.onViewChange || (() => onChange(cloneModel(state)));
  const isActive = options.isActive || (() => true);
  const onScaleChange = options.onScaleChange || (() => {});
  const navigationOnly = () => Boolean(state.navigationContext);
  let canvasSize = {width: 960, height: 540};
  let state = prepareNavigation(cloneModel(initialModel));
  let viewportGroup;
  let visibleFrames = [];
  let drawModeType = null; // null | UML fragment operator | "ref"
  let dragAction = null;

  containerEl.classList.add("dsd-editor-root");
  containerEl.innerHTML = "";

  const banner = document.createElement("div");
  banner.className = "dsd-draw-banner";
  banner.hidden = true;
  containerEl.appendChild(banner);

  const svg = createSvgElement(document, "svg", { class: "dsd-svg-canvas", tabindex: 0, "aria-label": "Sequence diagram. Wheel to zoom; drag background to pan; 1–3 to set depth." });
  containerEl.appendChild(svg);

  function startDrawMode(type) {
    if (navigationOnly()) return;
    drawModeType = type;
    svg.classList.add("dsd-crosshair");
    const kindLabel = type === "ref" ? "ref (Interaction Use)" : `"${type}" combined fragment`;
    banner.textContent = `Draw mode: Drag a rectangle on the canvas to create a ${kindLabel} (Esc to cancel).`;
    banner.hidden = false;
  }

  function cancelDrawMode() {
    drawModeType = null;
    svg.classList.remove("dsd-crosshair");
    banner.hidden = true;
  }

  const contextMenu = createContextMenu(containerEl, {
    onSelectType(type) {
      startDrawMode(type);
    },
  });

  const interactionModal = createInteractionModal(containerEl);
  const elementModal = createElementModal(containerEl);

  function getSvgPoint(clientX, clientY, inverse = null) {
    return new DOMPoint(clientX, clientY).matrixTransform(inverse || viewportGroup.getScreenCTM().inverse());
  }

  function applyViewport() {
    viewportGroup.setAttribute('transform', viewportTransform(state.navigation.viewport));
  }

  function setViewport(view) {
    state.navigation.viewport = view;
    applyViewport();
    onScaleChange(view.zoom);
    onViewChange();
  }

  function zoomAtClient(clientX, clientY, factor) {
    const point = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
    setViewport(zoomAt(state.navigation.viewport, point.x, point.y, factor));
  }

  function updateState(nextState, emit = true) {
    if (emit && nextState.meta?.source && !nextState.meta.sourceStale && sequenceBehavior(state) !== sequenceBehavior(nextState)) {
      nextState = { ...nextState, meta: { ...nextState.meta, sourceStale: true } };
    }
    state = nextState;
    render();
    if (emit) onChange(cloneModel(state));
  }

  function sequenceBehavior(model) {
    return JSON.stringify([
      model.lifelines.map(({ x, headerWidth, ...line }) => line),
      model.messages.map(({ y, ...message }) => message),
      model.fragments.map(({ x, y, width, height, dividers, operands, ...fragment }) => ({
        ...fragment, operands: operands?.map(({ dividerY, ...operand }) => operand),
      })),
      (model.references || []).map(({ x, y, width, height, ...reference }) => reference),
    ]);
  }

  function getAvailableInteractions() {
    const set = new Set();
    for (const msg of state.messages) {
      if (msg.interaction) set.add(msg.interaction);
    }
    return [...set];
  }

  function openFragmentEditor(fragmentId) {
    if (navigationOnly()) return;
    const frag = state.fragments.find((f) => f.id === fragmentId);
    if (!frag) return;
    if (frag.type === "ignore" || frag.type === "consider") {
      interactionModal.open(frag, getAvailableInteractions(), {
        onAdd(fId, name) {
          updateState(addFragmentInteraction(state, fId, name));
          return state.fragments.find((f) => f.id === fId);
        },
        onRemove(fId, name) {
          updateState(removeFragmentInteraction(state, fId, name));
          return state.fragments.find((f) => f.id === fId);
        },
        onDelete(fId) {
          updateState(deleteUserFragment(state, fId));
        },
      });
    } else {
      elementModal.openFragmentDialog({
        fragment: frag,
        onSave(patch) {
          updateState(updateFragment(state, frag.id, patch));
        },
        onDelete(fId) {
          updateState(deleteUserFragment(state, fId));
        },
      });
    }
  }

  function openAddLifeline() {
    if (navigationOnly()) return;
    cancelDrawMode();
    elementModal.openLifelineDialog({
      lifeline: null,
      onSave(spec) {
        const { model: next } = addLifeline(state, spec);
        updateState(next);
      },
    });
  }

  function openEditLifeline(lifelineId) {
    if (navigationOnly()) return;
    const ll = state.lifelines.find((l) => l.id === lifelineId);
    if (!ll) return;
    elementModal.openLifelineDialog({
      lifeline: ll,
      onSave(patch) {
        updateState(updateLifeline(state, ll.id, patch));
      },
      onDelete(id) {
        updateState(deleteLifeline(state, id));
      },
    });
  }

  function openAddMessage() {
    if (navigationOnly()) return;
    cancelDrawMode();
    elementModal.openMessageDialog({
      message: null,
      lifelines: state.lifelines,
      onSave(spec) {
        const { model: next } = addMessage(state, spec);
        updateState(next);
      },
    });
  }

  function openEditMessage(messageId) {
    if (navigationOnly()) return;
    const msg = state.messages.find((m) => m.id === messageId);
    if (!msg) return;
    elementModal.openMessageDialog({
      message: msg,
      lifelines: state.lifelines,
      onSave(patch) {
        updateState(updateMessage(state, msg.id, patch));
      },
      onDelete(id) {
        updateState(deleteMessage(state, id));
      },
    });
  }

  function openEditReference(refId) {
    if (navigationOnly()) return;
    const ref = (state.references || []).find((r) => r.id === refId);
    if (!ref) return;
    elementModal.openReferenceDialog({
      reference: ref,
      onSave(patch) {
        updateState(updateReference(state, ref.id, patch));
      },
      onDelete(id) {
        updateState(deleteReference(state, id));
      },
    });
  }

  function render() {
    const rendered = renderSequenceModel(svg, state, { interactive: true });
    visibleFrames = rendered.frameHandles;
    canvasSize = rendered.canvas;
    onScaleChange(state.navigation.viewport.zoom);
    // A single transform moves the complete drawing. The model coordinates never change.
    viewportGroup = createSvgElement(document, 'g', { class: 'dsd-viewport' });
    while (svg.firstChild) viewportGroup.appendChild(svg.firstChild);
    svg.appendChild(viewportGroup);
    svg.removeAttribute('viewBox');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    applyViewport();

    // 1. Wire Lifeline interactions (horizontal drag + double-click to edit role/label)
    for (const ll of state.lifelines) {
      const entry = rendered.lifelines.get(ll.id);
      if (!entry) continue;

      entry.group.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || drawModeType) return;
        e.stopPropagation();
        const pt = getSvgPoint(e.clientX, e.clientY);
        dragAction = {
          kind: "lifeline",
          id: ll.id,
          offsetX: ll.x - pt.x,
        };
      });

      entry.headerGroup.addEventListener("dblclick", (e) => {
        if (drawModeType) return;
        e.stopPropagation();
        dragAction = null;
        openEditLifeline(ll.id);
      });
    }

    // 2. Wire Combined Fragment interactions (tab drag/click, operand divider drag, corner resize)
    for (const frag of state.fragments) {
      const entry = rendered.fragments.get(frag.id);
      if (!entry) continue;

      entry.tagGroup.classList.add("dsd-clickable");
      let movedDuringFragDrag = false;

      entry.tagGroup.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || drawModeType) return;
        e.stopPropagation();
        movedDuringFragDrag = false;
        const pt = getSvgPoint(e.clientX, e.clientY);
        dragAction = {
          kind: "fragment-move",
          id: frag.id,
          lastX: pt.x,
          lastY: pt.y,
          onMoved: () => {
            movedDuringFragDrag = true;
          },
        };
      });

      entry.tagGroup.addEventListener("click", (e) => {
        if (movedDuringFragDrag || drawModeType) return;
        e.stopPropagation();
        openFragmentEditor(frag.id);
      });

      if (entry.resizeHandle) {
        entry.resizeHandle.addEventListener("mousedown", (e) => {
          if (e.button !== 0 || drawModeType) return;
          e.stopPropagation();
          const pt = getSvgPoint(e.clientX, e.clientY);
          dragAction = {
            kind: "fragment-resize",
            id: frag.id,
            startX: pt.x,
            startY: pt.y,
            origW: frag.width,
            origH: frag.height,
          };
        });
      }

      for (const divHandle of entry.dividerHandles) {
        divHandle.group.addEventListener("mousedown", (e) => {
          if (e.button !== 0 || drawModeType) return;
          e.stopPropagation();
          const pt = getSvgPoint(e.clientX, e.clientY);
          dragAction = {
            kind: "fragment-divider",
            id: frag.id,
            dividerIndex: divHandle.index,
            offsetY: divHandle.y - pt.y,
          };
        });
      }
    }

    // 3. Wire Interaction Reference (`ref`) interactions (move, resize, double-click edit)
    for (const ref of state.references || []) {
      const entry = rendered.references.get(ref.id);
      if (!entry) continue;

      entry.bodyGroup.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || drawModeType) return;
        e.stopPropagation();
        const pt = getSvgPoint(e.clientX, e.clientY);
        dragAction = {
          kind: "reference-move",
          id: ref.id,
          lastX: pt.x,
          lastY: pt.y,
        };
      });

      entry.bodyGroup.addEventListener("dblclick", (e) => {
        if (drawModeType) return;
        e.stopPropagation();
        dragAction = null;
        openEditReference(ref.id);
      });

      if (entry.resizeHandle) {
        entry.resizeHandle.addEventListener("mousedown", (e) => {
          if (e.button !== 0 || drawModeType) return;
          e.stopPropagation();
          const pt = getSvgPoint(e.clientX, e.clientY);
          dragAction = {
            kind: "reference-resize",
            id: ref.id,
            startX: pt.x,
            startY: pt.y,
            origW: ref.width,
            origH: ref.height,
          };
        });
      }
    }

    // 4. Wire Message interactions (vertical drag + double-click to edit UML type/label/guard)
    for (const msg of state.messages) {
      const group = rendered.messages.get(msg.id);
      if (!group) continue;

      group.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || drawModeType) return;
        e.stopPropagation();
        const inverse = group.getScreenCTM().inverse();
        const pt = getSvgPoint(e.clientX, e.clientY, inverse);
        dragAction = {
          inverse,
          kind: "message",
          id: msg.id,
          offsetY: msg.y - pt.y,
        };
      });

      group.addEventListener("dblclick", (e) => {
        if (drawModeType) return;
        e.stopPropagation();
        dragAction = null;
        openEditMessage(msg.id);
      });
    }

    // 5. Wire UML Notes (free drag)
    for (const note of state.notes || []) {
      const group = rendered.notes.get(note.id);
      if (!group) continue;
      group.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || drawModeType) return;
        e.stopPropagation();
        const inverse = group.getScreenCTM().inverse();
        const pt = getSvgPoint(e.clientX, e.clientY, inverse);
        dragAction = {
          inverse,
          kind: "note-move",
          id: note.id,
          lastX: pt.x,
          lastY: pt.y,
        };
      });
    }
  }

  // Canvas interactions: right-click context menu & draw-mode rectangle
  const onContextMenu = (e) => {
    if (!isActive()) return;
    e.preventDefault();
    svg.focus({ preventScroll: true });
    const matches = visibleFrames.map(handle => ({ handle,
      distance: boundaryDistance(handle.border.getBoundingClientRect(), e.clientX, e.clientY) }))
      .filter(item => item.distance <= 4)
      .sort((a, b) => a.distance - b.distance || b.handle.path.length - a.handle.path.length);
    const selected = matches[0]?.handle;
    if (!selected || drawModeType) {
      if (!navigationOnly()) contextMenu.show(e.clientX, e.clientY);
      return;
    }
    const commands = frameCommands(selected.mode).map(([label, mode]) => ({ label,
      run() {
        updateState({ ...state, navigation: changeMode(state.navigation, selected.path, mode) });
        svg.focus({ preventScroll: true });
      }
    }));
    commands.push({ label: 'Open in New Window', disabled: !options.onOpenFrame || (selected.kind === 'ref' && !selected.target),
      run() { options.onOpenFrame(selected, cloneModel(state)); } });
    contextMenu.show(e.clientX, e.clientY, commands);
  };

  const focusDiagram = () => svg.focus({ preventScroll: true });
  const onWheel = e => {
    if (!isActive() || !svg.getScreenCTM()) return;
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1);
    zoomAtClient(e.clientX, e.clientY, Math.exp(-pixels * 0.002));
  };
  const onSvgMouseDown = (e) => {
    contextMenu.hide();
    if (e.button !== 0) return;
    if (!drawModeType) {
      // Editing handlers stop propagation. Only actual empty canvas initiates pan.
      if (e.target === svg || (e.target.classList.contains('dsd-canvas-bg') || e.target.matches('.sd-frame > rect')) && !e.target.closest('.dsd-nested-interaction')) {
        dragAction = { kind: 'pan', x: e.clientX, y: e.clientY, view: { ...state.navigation.viewport } };
        svg.classList.add('dsd-panning');
      }
      return;
    }
    const pt = getSvgPoint(e.clientX, e.clientY);
    const preview = createSvgElement(document, "rect", {
      x: pt.x,
      y: pt.y,
      width: 1,
      height: 1,
      class: "dsd-draw-preview",
    });
    viewportGroup.appendChild(preview);
    dragAction = {
      kind: "draw-block",
      type: drawModeType,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y,
      preview,
    };
  };

  const onWindowMouseMove = (e) => {
    if (!isActive()) { dragAction = null; return; }
    if (!dragAction) return;
    if (dragAction.kind === 'pan') {
      const view = dragAction.view;
      setViewport({ ...view, panX: view.panX + e.clientX - dragAction.x, panY: view.panY + e.clientY - dragAction.y });
      return;
    }
    const pt = getSvgPoint(e.clientX, e.clientY, dragAction.inverse);

    if (dragAction.kind === "lifeline") {
      updateState(moveLifeline(state, dragAction.id, pt.x + dragAction.offsetX));
    } else if (dragAction.kind === "message") {
      updateState(moveMessage(state, dragAction.id, pt.y + dragAction.offsetY));
    } else if (dragAction.kind === "fragment-move") {
      const dx = pt.x - dragAction.lastX;
      const dy = pt.y - dragAction.lastY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        dragAction.onMoved();
        dragAction.lastX = pt.x;
        dragAction.lastY = pt.y;
        updateState(moveFragment(state, dragAction.id, dx, dy));
      }
    } else if (dragAction.kind === "fragment-resize") {
      const width = dragAction.origW + (pt.x - dragAction.startX);
      const height = dragAction.origH + (pt.y - dragAction.startY);
      updateState(resizeFragment(state, dragAction.id, { width, height }));
    } else if (dragAction.kind === "fragment-divider") {
      updateState(
        moveFragmentDivider(
          state,
          dragAction.id,
          dragAction.dividerIndex,
          pt.y + dragAction.offsetY
        )
      );
    } else if (dragAction.kind === "reference-move") {
      const dx = pt.x - dragAction.lastX;
      const dy = pt.y - dragAction.lastY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        dragAction.lastX = pt.x;
        dragAction.lastY = pt.y;
        updateState(moveReference(state, dragAction.id, dx, dy));
      }
    } else if (dragAction.kind === "reference-resize") {
      const width = dragAction.origW + (pt.x - dragAction.startX);
      const height = dragAction.origH + (pt.y - dragAction.startY);
      updateState(resizeReference(state, dragAction.id, { width, height }));
    } else if (dragAction.kind === "note-move") {
      const dx = pt.x - dragAction.lastX;
      const dy = pt.y - dragAction.lastY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        dragAction.lastX = pt.x;
        dragAction.lastY = pt.y;
        updateState(moveNote(state, dragAction.id, dx, dy));
      }
    } else if (dragAction.kind === "draw-block") {
      dragAction.x2 = pt.x;
      dragAction.y2 = pt.y;
      const x = Math.min(dragAction.x1, pt.x);
      const y = Math.min(dragAction.y1, pt.y);
      const w = Math.abs(pt.x - dragAction.x1);
      const h = Math.abs(pt.y - dragAction.y1);
      dragAction.preview.setAttribute("x", String(x));
      dragAction.preview.setAttribute("y", String(y));
      dragAction.preview.setAttribute("width", String(w));
      dragAction.preview.setAttribute("height", String(h));
    }
  };

  const onWindowMouseUp = () => {
    if (!isActive()) { dragAction = null; svg.classList.remove("dsd-panning"); return; }
    if (!dragAction) return;
    if (dragAction.kind === "draw-block") {
      const { type, x1, y1, x2, y2, preview } = dragAction;
      preview.remove();
      cancelDrawMode();
      let next;
      if (type === "ref") {
        ({ model: next } = addReference(state, { label: "SubInteraction", x1, y1, x2, y2 }));
      } else if (type === "ignore" || type === "consider") {
        ({ model: next } = createUserFragment(state, { type, x1, y1, x2, y2 }));
      } else {
        ({ model: next } = createCombinedFragment(state, { type, x1, y1, x2, y2 }));
      }
      updateState(next);
    }
    dragAction = null;
    svg.classList.remove('dsd-panning');
  };

  const onKeyDown = (e) => {
    if (!isActive()) return;
    if (e.key === "Escape" && drawModeType) {
      dragAction?.preview?.remove();
      cancelDrawMode();
      dragAction = null;
    }
    if (document.activeElement !== svg) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && ['1', '2', '3'].includes(e.key)) {
      e.preventDefault();
      updateState({ ...state, navigation: changeDepth(state.navigation, Number(e.key)) });
    } else if (e.ctrlKey && ['+', '=', '-', '_', 'Add', 'Subtract'].includes(e.key)) {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAtClient(rect.left + rect.width / 2, rect.top + rect.height / 2,
        ['-', '_', 'Subtract'].includes(e.key) ? 1 / 1.2 : 1.2);
    }
  };

  svg.addEventListener('mousedown', focusDiagram, true);
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener("contextmenu", onContextMenu);
  svg.addEventListener("mousedown", onSvgMouseDown);
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  document.addEventListener("keydown", onKeyDown);

  render();

  return {
    deactivate() {
      dragAction?.preview?.remove();
      dragAction = null;
      cancelDrawMode();
      contextMenu.hide();
      interactionModal.close();
      elementModal.close();
      svg.classList.remove('dsd-panning');
    },
    getScale() { return state.navigation.viewport.zoom; },
    setScale(scale) {
      const rect = svg.getBoundingClientRect();
      zoomAtClient(rect.left + rect.width / 2, rect.top + rect.height / 2, scale / state.navigation.viewport.zoom);
      return state.navigation.viewport.zoom;
    },
    fitToContainer() {
      const rect = svg.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return state.navigation.viewport.zoom;
      const zoom = Math.max(.05, Math.min(1.1, (rect.width - 32) / canvasSize.width, (rect.height - 32) / canvasSize.height));
      setViewport({zoom, panX: 16, panY: 16});
      return zoom;
    },
    getModel() {
      return cloneModel(state);
    },
    setModel(nextModel) {
      cancelDrawMode();
      dragAction = null;
      contextMenu.hide();
      interactionModal.close();
      elementModal.close();
      updateState(prepareNavigation(cloneModel(nextModel)), false);
    },
    setExternalContext(visible) {
      state.navigation.externalContext = Boolean(visible);
      onChange(cloneModel(state));
    },
    exportSvg() {
      return renderModelToSvgString(state);
    },
    openAddLifeline,
    openAddMessage,
    startDrawMode,
    destroy() {
      svg.removeEventListener('mousedown', focusDiagram, true);
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener("contextmenu", onContextMenu);
      svg.removeEventListener("mousedown", onSvgMouseDown);
      window.removeEventListener("mousemove", onWindowMouseMove);
      window.removeEventListener("mouseup", onWindowMouseUp);
      document.removeEventListener("keydown", onKeyDown);
      contextMenu.destroy();
      interactionModal.destroy();
      elementModal.destroy();
      containerEl.innerHTML = "";
    },
  };
}

export { SVG_NS };
