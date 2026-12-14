/**
 * Floating HTML context menu (right-click) and interactive modals for:
 *  - `ignore` / `consider` interaction-list editing
 *  - Adding & editing UML messages (all 8 UML 2.5.1 arrow types)
 *  - Adding & editing lifelines (participant, actor, boundary, control, entity, database)
 *  - Editing combined fragment operators, labels, and operand guards
 *  - Editing UML interaction references (`ref`)
 */

const MESSAGE_TYPE_OPTIONS = [
  { value: "synchronous", label: "Synchronous call (solid + filled arrow)" },
  { value: "asynchronous", label: "Asynchronous call (solid + open arrow)" },
  { value: "reply", label: "Reply message (dashed + open arrow)" },
  { value: "self", label: "Self message (loop on same lifeline)" },
  { value: "create", label: "Creation message (dashed -> lifeline header)" },
  { value: "destroy", label: "Destruction message (solid -> X termination)" },
  { value: "found", label: "Found message (● -> lifeline)" },
  { value: "lost", label: "Lost message (lifeline -> ●)" },
];

const LIFELINE_ROLE_OPTIONS = [
  { value: "participant", label: "Participant (standard box)" },
  { value: "actor", label: "Actor (stick figure)" },
  { value: "boundary", label: "«boundary»" },
  { value: "control", label: "«control»" },
  { value: "entity", label: "«entity»" },
  { value: "database", label: "«database»" },
];

const FRAGMENT_OPERATOR_OPTIONS = [
  "alt",
  "par",
  "loop",
  "opt",
  "break",
  "critical",
  "neg",
  "assert",
  "ignore",
  "consider",
  "strict",
  "seq",
];

/**
 * Creates a right-click context menu for drawing UML combined fragments or references.
 *
 * @param {HTMLElement} containerEl
 * @param {{ onSelectType: (type: string) => void }} handlers
 */
export function createContextMenu(containerEl, { onSelectType }) {
  const menu = document.createElement("div");
  menu.className = "dsd-context-menu";
  menu.hidden = true;

  const groups = [
    [
      { type: "consider", label: "Draw consider block" },
      { type: "ignore", label: "Draw ignore block" },
    ],
    [
      { type: "alt", label: "Draw alt fragment" },
      { type: "par", label: "Draw par fragment" },
      { type: "loop", label: "Draw loop fragment" },
      { type: "opt", label: "Draw opt fragment" },
      { type: "break", label: "Draw break fragment" },
      { type: "critical", label: "Draw critical fragment" },
    ],
    [{ type: "ref", label: "Draw ref (Interaction Use)" }],
  ];

  groups.forEach((group, groupIdx) => {
    if (groupIdx > 0) {
      const sep = document.createElement("div");
      sep.className = "dsd-context-menu-sep";
      menu.appendChild(sep);
    }
    for (const item of group) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dsd-context-menu-item";
      btn.textContent = item.label;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        hide();
        onSelectType(item.type);
      });
      menu.appendChild(btn);
    }
  });

  document.body.appendChild(menu);

  const drawingItems = Array.from(menu.children);
  function show(clientX, clientY, commands = null) {
    menu.replaceChildren();
    if (commands) {
      const heading = document.createElement('div');
      heading.className = 'dsd-menu-heading';
      heading.textContent = 'Interaction Display';
      menu.appendChild(heading);
      for (const command of commands) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dsd-context-menu-item';
        button.textContent = command.label;
        button.disabled = Boolean(command.disabled);
        button.addEventListener('click', e => {
          e.stopPropagation();
          hide();
          command.run();
        });
        menu.appendChild(button);
      }
    } else menu.append(...drawingItems);
    menu.hidden = false;
    const menuRect = menu.getBoundingClientRect();
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - menuRect.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - menuRect.height - margin);
    const left = Math.max(margin, Math.min(clientX, maxLeft));
    const top = Math.max(margin, Math.min(clientY, maxTop));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function hide() {
    menu.hidden = true;
  }

  const onDocClick = () => hide();
  const onKeyDown = (e) => {
    if (e.key === "Escape") hide();
  };
  const onViewportChange = () => hide();

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", onViewportChange);
  containerEl.addEventListener("scroll", onViewportChange);

  return {
    show,
    hide,
    destroy() {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      containerEl.removeEventListener("scroll", onViewportChange);
      menu.remove();
    },
  };
}

/**
 * Creates an interaction-list editor modal for `ignore` / `consider` fragments
 * (supports both `"generated"` and `"user"` fragments).
 *
 * @param {HTMLElement} containerEl
 */
export function createInteractionModal(containerEl) {
  const backdrop = document.createElement("div");
  backdrop.className = "dsd-modal-backdrop";
  backdrop.hidden = true;

  const modal = document.createElement("div");
  modal.className = "dsd-modal";
  backdrop.appendChild(modal);

  const header = document.createElement("div");
  header.className = "dsd-modal-header";
  const titleEl = document.createElement("h3");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "dsd-modal-close";
  closeBtn.textContent = "×";
  header.append(titleEl, closeBtn);

  const metaEl = document.createElement("div");
  metaEl.className = "dsd-modal-meta";

  const chipsEl = document.createElement("div");
  chipsEl.className = "dsd-chip-list";

  const form = document.createElement("form");
  form.className = "dsd-modal-form";
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Add an interaction (e.g. i3)...";
  const addBtn = document.createElement("button");
  addBtn.type = "submit";
  addBtn.textContent = "Add";
  form.append(input, addBtn);

  const suggestionsWrap = document.createElement("div");
  suggestionsWrap.className = "dsd-suggestions";

  const footer = document.createElement("div");
  footer.className = "dsd-modal-footer";
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "dsd-btn-danger";
  deleteBtn.textContent = "Delete User Block";
  const doneBtn = document.createElement("button");
  doneBtn.type = "button";
  doneBtn.className = "dsd-btn-primary";
  doneBtn.textContent = "Done";
  footer.append(deleteBtn, doneBtn);

  modal.append(header, metaEl, chipsEl, form, suggestionsWrap, footer);
  containerEl.appendChild(backdrop);

  let activeCallbacks = null;
  let activeFragment = null;
  let activeAvailableInteractions = [];

  function render() {
    if (!activeFragment) return;
    titleEl.textContent = `${activeFragment.type} — Interaction List`;
    metaEl.textContent = `ID: ${activeFragment.id} (${activeFragment.origin})`;
    deleteBtn.hidden = activeFragment.origin !== "user";

    chipsEl.innerHTML = "";
    if (!activeFragment.interactions || activeFragment.interactions.length === 0) {
      const empty = document.createElement("span");
      empty.className = "dsd-empty-hint";
      empty.textContent = "No interactions listed yet.";
      chipsEl.appendChild(empty);
    } else {
      for (const name of activeFragment.interactions) {
        const chip = document.createElement("span");
        chip.className = "dsd-chip";
        const label = document.createElement("span");
        label.textContent = name;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.title = `Remove ${name}`;
        remove.addEventListener("click", () => {
          activeFragment = activeCallbacks.onRemove(activeFragment.id, name);
          render();
        });
        chip.append(label, remove);
        chipsEl.appendChild(chip);
      }
    }

    suggestionsWrap.innerHTML = "";
    const remaining = activeAvailableInteractions.filter(
      (i) => !(activeFragment.interactions || []).includes(i)
    );
    if (remaining.length > 0) {
      const hint = document.createElement("span");
      hint.className = "dsd-suggestions-label";
      hint.textContent = "Quick add:";
      suggestionsWrap.appendChild(hint);
      for (const name of remaining) {
        const qBtn = document.createElement("button");
        qBtn.type = "button";
        qBtn.className = "dsd-suggestion-btn";
        qBtn.textContent = `+ ${name}`;
        qBtn.addEventListener("click", () => {
          activeFragment = activeCallbacks.onAdd(activeFragment.id, name);
          render();
        });
        suggestionsWrap.appendChild(qBtn);
      }
    }
  }

  function open(fragment, availableInteractions, callbacks) {
    activeFragment = fragment;
    activeAvailableInteractions = availableInteractions;
    activeCallbacks = callbacks;
    backdrop.hidden = false;
    render();
    input.focus();
  }

  function close() {
    backdrop.hidden = true;
    activeFragment = null;
    activeCallbacks = null;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!activeFragment || !activeCallbacks) return;
    const val = input.value.trim();
    if (!val) return;
    activeFragment = activeCallbacks.onAdd(activeFragment.id, val);
    input.value = "";
    render();
  });

  deleteBtn.addEventListener("click", () => {
    if (!activeFragment || !activeCallbacks) return;
    activeCallbacks.onDelete(activeFragment.id);
    close();
  });

  closeBtn.addEventListener("click", close);
  doneBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const onKeyDown = (e) => {
    if (!backdrop.hidden && e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKeyDown);

  return {
    open,
    close,
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
    },
  };
}

/**
 * Generic lightweight UML element inspector/creator modal for:
 *  - Messages (all 8 UML 2.5.1 arrow types)
 *  - Lifelines (participant, actor, stereotypes)
 *  - Combined fragments (operator, label, operand guards)
 *  - Interaction references (`ref`)
 */
export function createElementModal(containerEl) {
  const backdrop = document.createElement("div");
  backdrop.className = "dsd-modal-backdrop";
  backdrop.hidden = true;

  const modal = document.createElement("div");
  modal.className = "dsd-modal dsd-element-modal";
  backdrop.appendChild(modal);

  const header = document.createElement("div");
  header.className = "dsd-modal-header";
  const titleEl = document.createElement("h3");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "dsd-modal-close";
  closeBtn.textContent = "×";
  header.append(titleEl, closeBtn);

  const form = document.createElement("form");
  form.className = "dsd-element-form";

  const fieldsContainer = document.createElement("div");
  fieldsContainer.className = "dsd-form-fields";

  const errorEl = document.createElement("div");
  errorEl.className = "dsd-form-error";
  errorEl.hidden = true;

  const footer = document.createElement("div");
  footer.className = "dsd-modal-footer";
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "dsd-btn-danger";
  deleteBtn.textContent = "Delete";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "dsd-btn-secondary";
  cancelBtn.textContent = "Cancel";
  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "dsd-btn-primary";
  submitBtn.textContent = "Save";
  footer.append(deleteBtn, cancelBtn, submitBtn);

  form.append(fieldsContainer, errorEl, footer);
  modal.append(header, form);
  containerEl.appendChild(backdrop);

  let currentSubmit = null;
  let currentDelete = null;

  function makeField(labelText, control) {
    const wrap = document.createElement("label");
    wrap.className = "dsd-field";
    const span = document.createElement("span");
    span.className = "dsd-field-label";
    span.textContent = labelText;
    wrap.append(span, control);
    return wrap;
  }

  function makeSelect(options, selectedValue) {
    const select = document.createElement("select");
    for (const opt of options) {
      const o = document.createElement("option");
      const val = typeof opt === "string" ? opt : opt.value;
      const lbl = typeof opt === "string" ? opt : opt.label;
      o.value = val;
      o.textContent = lbl;
      if (val === selectedValue) o.selected = true;
      select.appendChild(o);
    }
    return select;
  }

  function makeInput(value = "", placeholder = "") {
    const inp = document.createElement("input");
    inp.type = "text";
    inp.value = value ?? "";
    inp.placeholder = placeholder;
    return inp;
  }

  function close() {
    backdrop.hidden = true;
    errorEl.hidden = true;
    currentSubmit = null;
    currentDelete = null;
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  function openForm({ title, submitLabel = "Save", showDelete = false, onSubmit, onDelete, buildFields }) {
    titleEl.textContent = title;
    submitBtn.textContent = submitLabel;
    deleteBtn.hidden = !showDelete;
    errorEl.hidden = true;
    fieldsContainer.innerHTML = "";
    currentSubmit = onSubmit;
    currentDelete = onDelete || null;
    const firstInput = buildFields(fieldsContainer);
    backdrop.hidden = false;
    if (firstInput && typeof firstInput.focus === "function") {
      firstInput.focus();
    }
  }

  function openMessageDialog({ message = null, lifelines = [], onSave, onDelete }) {
    const isEdit = Boolean(message);
    const llOptions = lifelines.map((l) => ({
      value: l.id,
      label: l.label ? `${l.label} (${l.id})` : l.id,
    }));
    const defaultSender = message?.sender || lifelines[0]?.id || "";
    const defaultReceiver =
      message?.receiver || (lifelines[1]?.id ?? lifelines[0]?.id ?? "");

    let typeSelect;
    let senderSelect;
    let receiverSelect;
    let labelInput;
    let guardInput;

    openForm({
      title: isEdit ? `Edit Message (${message.id})` : "Add UML Message",
      submitLabel: isEdit ? "Update Message" : "Add Message",
      showDelete: isEdit && typeof onDelete === "function",
      onDelete: () => {
        if (onDelete && message) onDelete(message.id);
      },
      buildFields(container) {
        typeSelect = makeSelect(MESSAGE_TYPE_OPTIONS, message?.type || "synchronous");
        senderSelect = makeSelect(llOptions, defaultSender);
        receiverSelect = makeSelect(llOptions, defaultReceiver);
        labelInput = makeInput(
          message?.label || message?.interaction || "",
          "e.g. authenticate(user, pwd)"
        );
        guardInput = makeInput(message?.guard || "", "Optional guard, e.g. valid");

        const senderField = makeField("Sender lifeline", senderSelect);
        const receiverField = makeField("Receiver lifeline", receiverSelect);

        const syncVisibility = () => {
          const t = typeSelect.value;
          senderField.hidden = t === "found";
          receiverField.hidden = t === "lost" || t === "self";
        };
        typeSelect.addEventListener("change", syncVisibility);
        syncVisibility();

        container.append(
          makeField("UML message type", typeSelect),
          senderField,
          receiverField,
          makeField("Label / interaction", labelInput),
          makeField("Guard condition (optional)", guardInput)
        );
        return labelInput;
      },
      onSubmit() {
        const type = typeSelect.value;
        const sender = type === "found" ? "" : senderSelect.value;
        const receiver =
          type === "lost" ? "" : type === "self" ? sender : receiverSelect.value;
        if (type !== "found" && !sender) {
          throw new Error("Please select a sender lifeline.");
        }
        if (type !== "lost" && !receiver) {
          throw new Error("Please select a receiver lifeline.");
        }
        if (type !== "self" && type !== "found" && type !== "lost" && sender === receiver) {
          throw new Error('Sender and receiver are identical — choose "Self message" type instead.');
        }
        const label = labelInput.value.trim();
        const guard = guardInput.value.trim();
        onSave({
          type,
          sender,
          receiver,
          interaction: message?.interaction || label || "msg",
          label,
          guard,
        });
      },
    });
  }

  function openLifelineDialog({ lifeline = null, onSave, onDelete }) {
    const isEdit = Boolean(lifeline);
    let idInput;
    let labelInput;
    let roleSelect;

    openForm({
      title: isEdit ? `Edit Lifeline (${lifeline.id})` : "Add UML Lifeline",
      submitLabel: isEdit ? "Update Lifeline" : "Add Lifeline",
      showDelete: isEdit && typeof onDelete === "function",
      onDelete: () => {
        if (onDelete && lifeline) onDelete(lifeline.id);
      },
      buildFields(container) {
        idInput = makeInput(lifeline?.id || "", "e.g. AuthService");
        if (isEdit) idInput.disabled = true;
        labelInput = makeInput(lifeline?.label || "", "Display label (defaults to ID)");
        roleSelect = makeSelect(LIFELINE_ROLE_OPTIONS, lifeline?.role || "participant");

        container.append(
          makeField("Lifeline ID", idInput),
          makeField("Display label", labelInput),
          makeField("UML participant role", roleSelect)
        );
        return isEdit ? labelInput : idInput;
      },
      onSubmit() {
        onSave({
          id: idInput.value.trim(),
          label: labelInput.value.trim(),
          role: roleSelect.value,
        });
      },
    });
  }

  function openFragmentDialog({ fragment, onSave, onDelete }) {
    let opSelect;
    let labelInput;
    let guardsInput;

    const existingGuards = Array.isArray(fragment.operands) && fragment.operands.length > 0
      ? fragment.operands.map((o) => o.guard || "").join(" | ")
      : fragment.guard || "";

    openForm({
      title: `Edit Fragment (${fragment.id})`,
      submitLabel: "Update Fragment",
      showDelete: fragment.origin === "user" && typeof onDelete === "function",
      onDelete: () => {
        if (onDelete) onDelete(fragment.id);
      },
      buildFields(container) {
        opSelect = makeSelect(FRAGMENT_OPERATOR_OPTIONS, fragment.type || "opt");
        labelInput = makeInput(fragment.label || "", "Optional custom tab label, e.g. loop(1, 3)");
        guardsInput = makeInput(
          existingGuards,
          "Separate operands with | (e.g. ok | not ok)"
        );

        container.append(
          makeField("UML operator", opSelect),
          makeField("Operator tab label (optional)", labelInput),
          makeField("Operand guard(s) (use | for multiple operands)", guardsInput)
        );
        return labelInput;
      },
      onSubmit() {
        const rawGuards = guardsInput.value;
        const parts = rawGuards.includes("|")
          ? rawGuards.split("|").map((s) => s.trim())
          : rawGuards.trim()
            ? [rawGuards.trim()]
            : [];
        const operands =
          parts.length > 1
            ? parts.map((g, i) => ({
                ...(fragment.operands?.[i]?.messageIds
                  ? { messageIds: fragment.operands[i].messageIds }
                  : {}),
                guard: g,
              }))
            : parts.length === 1
              ? [{ ...(fragment.operands?.[0]?.messageIds ? { messageIds: fragment.operands[0].messageIds } : {}), guard: parts[0] }]
              : [];

        onSave({
          type: opSelect.value,
          label: labelInput.value.trim(),
          guard: parts.length === 1 ? parts[0] : "",
          operands,
        });
      },
    });
  }

  function openReferenceDialog({ reference, onSave, onDelete }) {
    let labelInput;
    openForm({
      title: `Edit Interaction Reference (${reference.id})`,
      submitLabel: "Update Ref",
      showDelete: typeof onDelete === "function",
      onDelete: () => {
        if (onDelete) onDelete(reference.id);
      },
      buildFields(container) {
        labelInput = makeInput(reference.label || "", "e.g. SessionStart");
        container.append(makeField("Referenced interaction name", labelInput));
        return labelInput;
      },
      onSubmit() {
        const lbl = labelInput.value.trim();
        if (!lbl) throw new Error("Reference name cannot be empty.");
        onSave({ label: lbl });
      },
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!currentSubmit) return;
    try {
      currentSubmit();
      close();
    } catch (err) {
      showError(err.message || "Invalid input.");
    }
  });

  deleteBtn.addEventListener("click", () => {
    if (currentDelete) currentDelete();
    close();
  });

  closeBtn.addEventListener("click", close);
  cancelBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const onKeyDown = (e) => {
    if (!backdrop.hidden && e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKeyDown);

  return {
    openMessageDialog,
    openLifelineDialog,
    openFragmentDialog,
    openReferenceDialog,
    close,
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
    },
  };
}
