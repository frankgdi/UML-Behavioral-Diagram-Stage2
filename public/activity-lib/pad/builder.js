/*
 * builder.js — AST + interaction definitions -> semantic Diagram Model.
 *
 *   buildActivityDiagram(ast, context) -> model (no coordinates yet)
 *
 * The result contains nodes, edges, regions, partitions and notes exactly as
 * described in model.js, plus `layoutTree`: a description of the nesting
 * (sequence, branch, loop, region, ...) that layout.js uses to place nodes.
 * No coordinates are computed here.
 *
 * Context (the "Interaction definitions" JSON):
 *   {
 *     "interactions": { "i1": "Receive Order",
 *                       "i2": { "label": "Pay", "kind": "action|call|accept|acceptTime|send|object|centralBuffer|dataStore",
 *                               "lane": "Customer", "guard": "paid", "inputs": ["order : Order"],
 *                               "outputs": [{"name": "receipt", "type": "Receipt"}],
 *                               "type": "Order", "state": "paid", "note": "text" } },
 *     "objectFlows": [ { "from": "i1", "fromPin": "order", "to": "i3", "toPin": "order",
 *                        "object": "Order" | {"label": "Order", "type": "Order", "state": "new", "kind": "object|centralBuffer|dataStore"} } ],
 *     "notes": [ { "text": "...", "attachTo": "i2" } ]
 *   }
 * For compatibility with the P02 candidate, a context without "interactions"
 * is read as the interactions map itself.
 *
 * Semantic mapping (instructor's table; see README "Assumptions"):
 *   0, ◉          -> Flow Final (ends only that flow)
 *   C, ©          -> continuation into the enclosing process (no node)
 *   activityFinal -> 0 / ◉ inside that group become Activity Final
 *   top-level C   -> continues into the enclosing process: connector circle "C" (not a final node)
 *   alt           -> Decision ... Merge        par -> Fork ... Join
 *   fork(...)     -> Fork only; a later join[cond] synchronises
 *   loop          -> Merge -> Decision [cond] -> body -> back to Merge; [else] leaves
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});

  const ACTION_KINDS = ['action', 'call', 'accept', 'acceptTime', 'send', 'raise'];
  const OBJECT_KINDS = ['object', 'centralBuffer', 'dataStore'];
  const CONTROL_KINDS = ['initial', 'activityFinal', 'flowFinal', 'connector', 'decision', 'merge', 'fork', 'join'];
  const DEFINABLE_KINDS = ['action', 'call', 'accept', 'acceptTime', 'send', 'object', 'centralBuffer', 'dataStore'];
  const SPECIALIZED = new Set([
    'read','write','add','remove','clear','createLink','destroyLink','readLink','clearLink',
    'createObject','destroyObject','value','variable','readVariable','writeVariable',
    'readStructuralFeature','writeStructuralFeature','addStructuralFeatureValue',
    'removeStructuralFeatureValue','clearStructuralFeature','callOperation',
  ]);
  const KIND_ALIASES = {
    buffer: 'centralBuffer', centralbuffer: 'centralBuffer', datastore: 'dataStore', timeEvent: 'acceptTime',
    time: 'acceptTime', signal: 'send', sendSignal: 'send', acceptEvent: 'accept', event: 'accept', callBehavior: 'call'
  };

  class BuildError extends Error {
    constructor(message) { super(message); this.name = 'BuildError'; }
  }
  const fail = (message) => { throw new BuildError(message); };

  const isActionLike = (n) => ACTION_KINDS.includes(n.kind);
  const isObjectLike = (n) => OBJECT_KINDS.includes(n.kind);

  function normalizeContext(context) {
    if (context == null) context = {};
    if (typeof context !== 'object' || Array.isArray(context)) fail('Interaction definitions must be a JSON object');
    const reserved = ['interactions', 'objectFlows', 'notes', 'options'];
    const interactions = context.interactions != null
      ? context.interactions
      : Object.fromEntries(Object.entries(context).filter(([k]) => !reserved.includes(k)));
    if (typeof interactions !== 'object' || Array.isArray(interactions)) fail('"interactions" must be an object such as {"i1": "Receive Order"}');
    for (const key of ['objectFlows', 'notes']) {
      if (context[key] != null && !Array.isArray(context[key])) fail(`"${key}" must be a list`);
    }
    return { dependencies: context.dependencies, references: context.references || {}, uses: context.uses || [], interactions, objectFlows: context.objectFlows || [], notes: context.notes || [], options: context.options || {} };
  }

  function parsePin(spec, dir, owner) {
    if (typeof spec === 'string') {
      const [name, type] = spec.split(':').map((s) => s.trim());
      if (!name) fail(`${owner}: pin names must not be empty`);
      return { name, type: type || undefined, dir };
    }
    if (spec && typeof spec === 'object' && typeof spec.name === 'string' && spec.name.trim()) {
      return { ...spec, name: spec.name.trim(), type: spec.type || undefined, dir };
    }
    return fail(`${owner}: each pin must be a string like "order : Order" or {"name": "order", "type": "Order"}`);
  }

  const stripBrackets = (g) => String(g).trim().replace(/^\[(.*)\]$/s, '$1').trim();

  class Builder {
    constructor(context) {
      this.ctx = normalizeContext(context);
      this.model = AD.model.emptyModel();
      this.counters = { n: 0, e: 0, r: 0, p: 0, q: 0 };
      this.nodeById = new Map();
      this.byInteraction = new Map();
      this.partitionById = new Map();
      this.dimensionSets = [];
    }

    // ---------------- model primitives ----------------
    nextId(prefix) { return prefix + ++this.counters[prefix]; }

    addNode(kind, label, props, scope) {
      const id = this.nextId('n');
      const node = { id, kind, label: label || '', ...props };
      if (scope && scope.lane) node.lane = scope.lane;
      this.model.nodes.push(node);
      this.nodeById.set(id, node);
      return node;
    }

    addEdge(source, target, props = {}) {
      const edge = { id: this.nextId('e'), kind: props.kind || 'control', source, target };
      for (const key of ['guard', 'constraint', 'label', 'route', 'bypass', 'sourcePin', 'targetPin', 'flowStyle']) {
        if (props[key] != null && props[key] !== '') edge[key] = props[key];
      }
      this.model.edges.push(edge);
      return edge;
    }

    addRegion(kind, label, members, children) {
      const region = { id: this.nextId('r'), kind, label, members, children };
      this.model.regions.push(region);
      return region;
    }

    warn(message) { if (!this.model.warnings.includes(message)) this.model.warnings.push(message); }

    // ---------------- fragments ----------------
    // A fragment is the result of building one sub-expression:
    //   { tree, entry, exits:[{ref, guard?, route?, kind?}], pending, nodes:[ids], regions:[ids], empty? }
    // `empty` marks a pure continuation (C) that adds nothing to the diagram.
    empty() { return { tree: { t: 'empty' }, entry: null, exits: [], pending: false, nodes: [], regions: [], empty: true }; }

    single(node) {
      return { tree: { t: 'node', id: node.id }, entry: node.id, exits: [{ ref: node.id }], pending: false, nodes: [node.id], regions: [] };
    }

    connect(exits, target) {
      for (const x of exits) {
        this.addEdge(x.ref, target, { kind: x.kind, guard: x.guard, route: x.route, constraint: x.constraint, bypass: x.bypass });
      }
    }

    kindOf(ref) { const n = this.nodeById.get(ref); return n ? n.kind : 'region'; }

    seq(a, b) {
      if (a.empty) return b;
      if (b.empty) return a;
      if (!a.exits.length) {
        fail('Unreachable process: something follows a flow that has already terminated (0, ◉ or raise). Use C to continue instead.');
      }
      if (a.pending && this.kindOf(b.entry) !== 'join') {
        fail('The branches of fork(...) continue separately; synchronise them with ">> join" (or end each branch with 0).');
      }
      this.connect(a.exits, b.entry);
      const items = [...(a.tree.t === 'seq' ? a.tree.items : [a.tree]), ...(b.tree.t === 'seq' ? b.tree.items : [b.tree])];
      return {
        tree: { t: 'seq', items }, entry: a.entry, exits: b.exits, pending: b.pending,
        nodes: [...a.nodes, ...b.nodes], regions: [...a.regions, ...b.regions]
      };
    }

    // ---------------- interactions ----------------
    definition(id) {
      const d = this.ctx.interactions[id];
      if (d == null) return { label: id };
      if (typeof d === 'string') return { label: d };
      if (typeof d !== 'object' || Array.isArray(d)) fail(`Interaction ${id}: the definition must be a string or an object`);
      return { ...d, label: d.label != null ? String(d.label) : id };
    }

    resolveKind(id, d) {
      let kind = d.kind;
      let objectType = d.type;
      if (kind == null && d.type != null && (DEFINABLE_KINDS.includes(d.type) || KIND_ALIASES[d.type])) {
        kind = d.type; // P01-style metadata used "type" for the node kind
        objectType = undefined;
      }
      kind = KIND_ALIASES[kind] || kind || 'action';
      if (!DEFINABLE_KINDS.includes(kind)) fail(`Interaction ${id}: kind "${kind}" is not supported (use one of ${DEFINABLE_KINDS.join(', ')})`);
      return { kind, objectType };
    }

    interaction(id, scope, forceKind) {
      const occurrence = (this.byInteraction.get(id)?.length || 0) + 1;
      const uses = this.ctx.uses.filter(u => u.interaction === id && u.occurrence === occurrence);
      if (uses.length > 1) fail('Duplicate interaction occurrence: ' + id);
      const use = uses[0];
      const d = { ...this.definition(id), ...use };
      if (SPECIALIZED.has(d.kind)) { d.actionKind = d.kind; d.kind = 'action'; }
      let { kind, objectType } = this.resolveKind(id, d);
      if (forceKind === 'accept' && kind !== 'acceptTime') kind = 'accept';
      const pins = [];
      for (const [key, dir] of [['inputs', 'in'], ['outputs', 'out']]) {
        if (d[key] == null) continue;
        if (!Array.isArray(d[key])) fail(`Interaction ${id}: "${key}" must be a list`);
        for (const spec of d[key]) pins.push(parsePin(spec, dir, `Interaction ${id}`));
      }
      if (pins.length && !isActionLike({ kind })) fail(`Interaction ${id}: only actions can have pins (kind is ${kind})`);
      const props = { interaction: id, occurrence, usageId: use?.id || id + '#' + occurrence };
      if (this.model.nodes.some(n => n.usageId === props.usageId)) fail('Duplicate usage ID: ' + props.usageId);
      for (const key of ['interactionId','usageRecordId','conditionId','triggers','wrapper','operationRefId','signalRefId','targetProcessId','operation','behavior','bindings','signal','payload','target','event','time','actionKind','feature','association','ends','parameter','parameterDirection','streaming','rate','units','rateKind','selection','exception','ref'])
        if (d[key] != null) props[key] = d[key];
      if (scope.memberships?.length > 1) props.memberships = [...scope.memberships];
      if (scope.dims) props.dimensions = { ...scope.dimSelected };
      if (scope.dimExcluded) props.excluded = { ...scope.dimExcluded };
      if (scope.excludes?.length) props.excluded = Object.fromEntries(scope.excludes.map(e => [e.group.name, e.names]));
      if (OBJECT_KINDS.includes(kind)) {
        if (objectType) props.type = objectType;
        if (d.state) props.state = d.state;
      }
      if (d.keyword) props.keyword = d.keyword;
      if (d.guard) props.guard = d.guard;
      const laneScope = { lane: this.resolveLane(d.lane || (scope.objectLanes && d.bindings?.roleId), scope, id) };
      if (scope.dims) for (const dim of scope.dims.dims) {
        if (!props.dimensions[dim.name]) props.dimensions[dim.name] = dim.lanes.find(l => !(scope.dimExcluded[dim.name] || []).includes(l));
      }
      const node = this.addNode(kind, d.label, props, laneScope);
      if (pins.length) node.pins = pins.map((p) => ({ id: `${node.id}.${p.dir}.${p.name}`, ...p }));
      if (d.note) this.model.notes.push({ id: this.nextId('q'), text: String(d.note), attachTo: node.id });
      if (!this.byInteraction.has(id)) this.byInteraction.set(id, []);
      this.byInteraction.get(id).push(node.id);
      return node;
    }

    // ---------------- partitions (swimlanes) ----------------
    addPartition(label, parent) {
      const p = { id: this.nextId('p'), label, parent: parent || null, children: [] };
      this.model.partitions.push(p);
      this.partitionById.set(p.id, p);
      if (parent) this.partitionById.get(parent).children.push(p.id);
      return p;
    }

    findLane(name, group, scope, what) {
      const groups = [...scope.groups].reverse().filter((g) => !group || g.name === group);
      if (group && !groups.length) fail(`${what}: unknown partition group "${group}"`);
      for (const g of groups) {
        const hit = g.lanes.find((id) => this.partitionById.get(id).label === name);
        if (hit) return hit;
      }
      return fail(`${what}: unknown partition "${name}"${scope.groups.length ? '' : ' (no swimlanes[...] are declared around it)'}`);
    }

    resolveLane(laneName, scope, interactionId) {
      if (scope.dims) return this.dimensionLane(scope, laneName, interactionId);
      if (laneName) {
        if (!scope.groups.length) {
          const found = this.model.partitions.filter((p) => p.label === laneName);
          if (found.length === 1) return found[0].id;
          return fail(`Interaction ${interactionId}: lane "${laneName}" is not declared by swimlanes[...]`);
        }
        return this.findLane(laneName, '', scope, `Interaction ${interactionId}`);
      }
      if (scope.lane) return scope.lane;
      // notinlane: when exactly one partition remains, the action belongs to it.
      for (const ex of scope.excludes) {
        const remaining = ex.group.lanes.filter((id) => !ex.names.includes(this.partitionById.get(id).label));
        if (remaining.length === 1) return remaining[0];
      }
      return null;
    }

    // ---------------- multi-dimensional partitions ----------------
    // swimlanes["Role": "Customer", "Warehouse"], swimlanes["Phase": "Plan", "Ship"] in one group.
    // An action needs one partition per dimension (inlane / notinlane). Only combinations that
    // are used become partitions: "Role: Warehouse" holds "Phase: Plan" and "Phase: Ship", etc.
    declareDimensions(lanesAttrs, scope) {
      const unnamed = lanesAttrs.find((a) => !a.group || a.object);
      if (unnamed) fail('Several swimlanes[...] in one group are partition dimensions: name each one, e.g. swimlanes["Role": "Customer", "Clerk"], swimlanes["Phase": "Plan", "Ship"]. swimlanes[object] cannot be a dimension.');
      const names = lanesAttrs.map((a) => a.group);
      if (new Set(names).size !== names.length) fail('Two partition dimensions have the same name');
      const set = { parent: scope.lane || null, dims: lanesAttrs.map((a) => ({ name: a.group, lanes: a.names })), cells: new Map(), made: [] };
      this.dimensionSets.push(set);
      scope.dims = set;
      scope.dimSelected = Object.create(null);
      scope.dimExcluded = Object.create(null);
    }

    /** The dimension an inlane/notinlane name belongs to, or null when it is not a dimension name. */
    dimensionOf(scope, group, name, what) {
      if (!scope.dims) return null;
      const dims = scope.dims.dims;
      if (group) {
        const dim = dims.find((d) => d.name === group);
        if (!dim) return null;
        if (!dim.lanes.includes(name)) fail(`${what}: dimension "${group}" has no partition "${name}"`);
        return dim;
      }
      const hits = dims.filter((d) => d.lanes.includes(name));
      if (hits.length > 1) fail(`${what}["${name}"] is ambiguous: it is in dimensions ${hits.map((d) => `"${d.name}"`).join(' and ')}. Write ${what}["${hits[0].name}": "${name}"].`);
      return hits[0] || null;
    }

    dimensionLane(scope, laneName, interactionId) {
      const set = scope.dims;
      const chosen = Object.assign(Object.create(null), scope.dimSelected);
      if (laneName) {
        const hits = set.dims.filter((d) => d.lanes.includes(laneName));
        if (hits.length !== 1) fail(`Interaction ${interactionId}: lane "${laneName}" ${hits.length ? 'is in several dimensions' : 'is not a partition of any dimension'}`);
        if (chosen[hits[0].name] && chosen[hits[0].name] !== laneName) fail(`Interaction ${interactionId}: lane "${laneName}" conflicts with inlane["${hits[0].name}": "${chosen[hits[0].name]}"]`);
        chosen[hits[0].name] = laneName;
      }
      const path = [];
      for (const dim of set.dims) {
        let lane = chosen[dim.name];
        if (!lane) {
          const left = dim.lanes.filter((l) => !(scope.dimExcluded[dim.name] || []).includes(l));
          if (left.length !== 1) fail(`Interaction ${interactionId}: choose a partition of dimension "${dim.name}" with inlane["${dim.name}": ...]`);
          lane = left[0];
        }
        if ((scope.dimExcluded[dim.name] || []).includes(lane)) fail(`Interaction ${interactionId}: placed in "${lane}" but notinlane excludes it`);
        path.push([dim, lane]);
      }
      let parent = set.parent;
      const key = [];
      for (const [dim, lane] of path) {
        key.push(lane);
        const k = key.join('\u0000');
        if (!set.cells.has(k)) {
          const p = this.addPartition(`${dim.name}: ${lane}`, parent);
          p.order = path.slice(0, key.length).map(([d, l]) => d.lanes.indexOf(l));
          set.cells.set(k, p.id);
          set.made.push(p);
        }
        parent = set.cells.get(k);
      }
      return parent;
    }

    /** Put the partitions of each dimension set in declaration order (they were made on first use). */
    orderDimensionPartitions() {
      for (const set of this.dimensionSets) {
        if (!set.made.length) continue;
        const ids = new Set(set.made.map((p) => p.id));
        const parts = this.model.partitions;
        const first = parts.findIndex((p) => ids.has(p.id));
        const sorted = [...set.made].sort((a, b) => {
          for (let i = 0; i < Math.min(a.order.length, b.order.length); i++) if (a.order[i] !== b.order[i]) return a.order[i] - b.order[i];
          return a.order.length - b.order.length;
        });
        const rest = parts.filter((p) => !ids.has(p.id));
        rest.splice(first, 0, ...sorted);
        this.model.partitions = rest;
        for (const p of sorted) delete p.order;
      }
    }

    // ---------------- AST dispatch ----------------
    build(ast, scope) {
      switch (ast.type) {
        case 'continue': return this.empty();
        case 'terminate': return this.terminal(scope);
        case 'prefix': return this.seq(this.single(this.interaction(ast.id, scope)), this.build(ast.next, scope));
        case 'sequence': return ast.branches.map((b) => this.build(b, scope)).reduce((a, b) => this.seq(a, b), this.empty());
        case 'weak': {
          if (!Array.isArray(this.ctx.dependencies)) fail('Weak sequence requires explicit dependencies');
          const part = this.branch({type:'par', branches:ast.branches}, scope);
          const actions = part.nodes.map(id => this.nodeById.get(id)).filter(n => n.usageId);
          const source = part.entry, sink = part.exits[0].ref;
          const resolve = id => actions.find(n => n.usageId === id);
          actions.forEach((action, index) => { action.weakSequence = { group: source, operand: index }; });
          for (const dep of this.ctx.dependencies) {
            const a = resolve(dep.from), b = resolve(dep.to);
            if (!a && !b) continue;
            if (!a || !b || actions.indexOf(a) >= actions.indexOf(b)) fail('Invalid weak dependency');
            this.model.edges = this.model.edges.filter(e =>
              !(e.source === source && e.target === b.id) && !(e.source === a.id && e.target === sink));
            if (!this.model.edges.some(e => e.source === a.id && e.target === b.id)) this.addEdge(a.id, b.id);
          }
          return part;
        }
        case 'alt': case 'par': case 'fork': return this.branch(ast, scope);
        case 'join': return this.single(this.addNode('join', '', ast.cond ? { joinSpec: ast.cond } : {}, scope));
        case 'ref': {
          const d = this.ctx.interactions[ast.name];
          const label = typeof d === 'string' ? d : (d && d.label) || ast.name;
          return this.single(this.addNode('call', label, { ref: ast.name, targetProcessId: this.ctx.references[ast.name] }, scope));
        }
        case 'raise': {
          const node = this.addNode('raise', `raise ${ast.name}`, { exception: ast.name }, scope);
          node.pins = [{ id: `${node.id}.in.exception`, name: 'exception', type: ast.name, dir: 'in', role: 'value' }];
          const f = this.single(node);
          f.exits = [];
          return f;
        }
        case 'loop': return this.loop(ast, scope);
        case 'group': return this.group(ast, scope);
        default: return fail(`Unknown AST node "${ast.type}"`);
      }
    }

    terminal(scope) {
      const f = this.single(this.addNode(scope.activityFinal ? 'activityFinal' : 'flowFinal', '', {}, scope));
      f.exits = [];
      return f;
    }

    branch(ast, scope) {
      const isAlt = ast.type === 'alt';
      const explicitFork = ast.type === 'fork';
      const parts = ast.branches.map((b) => this.build(b, scope));
      const head = this.addNode(isAlt ? 'decision' : 'fork', '', {}, scope);
      head.branchKind = ast.type;
      const continuing = [];
      const trees = [];
      const nodes = [head.id];
      const regions = [];
      parts.forEach((f, i) => {
        let guard;
        if (isAlt) {
          const entryNode = f.entry && this.nodeById.get(f.entry);
          const g = ast.guards[i] || (entryNode && entryNode.guard) || '';
          guard = g ? `[${stripBrackets(g)}]` : undefined;
        }
        if (f.empty) {
          trees.push(null);
          continuing.push({ ref: head.id, guard, route: 'bypass', bypass: `${head.id}#${i}` });
          return;
        }
        if (f.pending) fail('A fork(...) inside an alt/par branch must be joined inside that branch.');
        this.addEdge(head.id, f.entry, { guard });
        trees.push(f.tree);
        nodes.push(...f.nodes);
        regions.push(...f.regions);
        continuing.push(...f.exits);
      });
      if (isAlt && ast.guards.length === 0 && parts.length > 1 && !parts.some((f) => f.entry && this.nodeById.get(f.entry) && this.nodeById.get(f.entry).guard)) {
        this.warn('alt without guards: the decision is drawn without guard labels (add alt [cond1, cond2] or "guard" in the definitions).');
      }
      let tail = null;
      let exits = continuing;
      if (!explicitFork) {
        if (ast.type === 'par' && continuing.length < parts.length) {
          this.warn('par: a branch that terminates (0 / ◉) is not synchronised; only the continuing branches meet at the join.');
        }
        if (continuing.length >= 2) {
          tail = this.addNode(isAlt ? 'merge' : 'join', '', {}, scope);
          nodes.push(tail.id);
          this.connect(continuing, tail.id);
          exits = [{ ref: tail.id }];
        }
      }
      return {
        tree: { t: 'branch', head: head.id, tail: tail && tail.id, branches: trees },
        entry: head.id, exits, pending: explicitFork && exits.length > 1, nodes, regions
      };
    }

    loop(ast, scope) {
      const body = this.build(ast.body, scope);
      if (body.empty) fail('A loop body must contain at least one action.');
      if (!body.exits.length) fail('The loop body always terminates, so it can never repeat. End the body with C.');
      if (body.pending) fail('A fork(...) inside a loop must be joined inside the loop body.');
      const merge = this.addNode('merge', '', {}, scope);
      const decision = this.addNode('decision', '', {}, scope);
      this.addEdge(merge.id, decision.id);
      const cond = ast.cond ? stripBrackets(ast.cond) : 'repeat';
      let constraint;
      if (ast.max != null) constraint = ast.min != null ? `{min = ${ast.min}, max = ${ast.max}}` : `{max = ${ast.max}}`;
      const test = this.addEdge(decision.id, body.entry, { guard: `[${cond}]`, constraint });
      decision.loop = { test:test.id, merge:merge.id, members:body.nodes.slice() };
      this.connect(body.exits.map((x) => ({ ...x, route: 'loopBack' })), merge.id);
      return {
        tree: { t: 'loop', merge: merge.id, decision: decision.id, body: body.tree },
        entry: merge.id, exits: [{ ref: decision.id, guard: '[else]', route: 'loopExit' }], pending: false,
        nodes: [merge.id, decision.id, ...body.nodes], regions: body.regions
      };
    }

    // ---------------- attributed groups ----------------
    group(ast, outer) {
      const scope = {
        ...outer,
        groups: [...outer.groups],
        excludes: [...outer.excludes],
        dimSelected: outer.dimSelected ? Object.assign(Object.create(null), outer.dimSelected) : outer.dimSelected,
        dimExcluded: outer.dimExcluded ? Object.assign(Object.create(null), outer.dimExcluded) : outer.dimExcluded
      };
      const lanesAttrs = ast.attrs.filter((a) => a.kind === 'swimlanes');
      if (scope.dims && lanesAttrs.length) fail('swimlanes[...] inside multi-dimensional partitions are not supported; declare every dimension in the same group.');
      const dimensionNames = new Set(lanesAttrs.map((a) => a.group));
      // Resolve an enclosing ordinary partition before declaring dimensions, so the
      // dimension set keeps that partition as its parent.
      if (lanesAttrs.length > 1) for (const at of ast.attrs.filter((a) => a.kind === 'inlane' && a.group && !dimensionNames.has(a.group))) {
        scope.memberships = at.names.map(name => this.findLane(name, at.group, scope, 'inlane'));
        scope.lane = scope.memberships[0];
      }
      if (lanesAttrs.length > 1) this.declareDimensions(lanesAttrs, scope);
      else for (const at of lanesAttrs) {
        let names = at.names;
        if (at.object) {
          names = [];
          scope.objectLanes = true;
          for (const d of [...Object.values(this.ctx.interactions), ...this.ctx.uses]) {
            const lane = d?.lane || d?.bindings?.roleId;
            if (lane && !names.includes(lane)) names.push(lane);
          }
          if (!names.length) fail('swimlanes[object] needs "lane" values in the interaction definitions.');
        }
        const parent = at.group ? this.addPartition(at.group, scope.lane).id : scope.lane;
        const lanes = names.map((name) => this.addPartition(name, parent).id);
        if (at.object) for (const id of lanes) {
          const lane = this.partitionById.get(id);
          lane.objectRef = lane.label;
        }
        scope.groups.push({ name: at.group, lanes });
      }
      for (const at of ast.attrs.filter((a) => a.kind === 'inlane')) {
        if (lanesAttrs.length > 1 && at.group && !dimensionNames.has(at.group)) continue;
        const dim = this.dimensionOf(scope, at.group, at.names[0], 'inlane');
        if (dim) {
          for (const name of at.names.slice(1)) {
            const other = this.dimensionOf(scope, at.group, name, 'inlane');
            if (!other || other === dim || scope.dimSelected[other.name] || scope.dimExcluded[other.name]?.includes(name)) fail('Conflicting dimension membership: ' + name);
            scope.dimSelected[other.name] = name;
          }
          if ((scope.dimExcluded[dim.name] || []).includes(at.names[0])) fail(`inlane and notinlane name the same partition "${at.names[0]}"`);
          if (scope.dimSelected[dim.name] && scope.dimSelected[dim.name] !== at.names[0]) fail(`inlane selects both "${scope.dimSelected[dim.name]}" and "${at.names[0]}" in dimension "${dim.name}"`);
          scope.dimSelected[dim.name] = at.names[0];
          continue;
        }
        scope.memberships = at.names.map(name => this.findLane(name, at.group, scope, 'inlane'));
        scope.lane = scope.memberships[0];
      }
      for (const at of ast.attrs.filter((a) => a.kind === 'notinlane')) {
        const dimNames = at.names.map((name) => this.dimensionOf(scope, at.group, name, 'notinlane'));
        if (dimNames.some(Boolean)) {
          scope.dimExcluded = Object.assign(Object.create(null), scope.dimExcluded);
          at.names.forEach((name, i) => {
            const dim = dimNames[i];
            if (!dim) fail(`notinlane: unknown partition "${name}"`);
            if (scope.dimSelected[dim.name] === name) fail(`inlane and notinlane name the same partition "${name}"`);
            scope.dimExcluded[dim.name] = [...(scope.dimExcluded[dim.name] || []), name];
          });
          continue;
        }
        const group = [...scope.groups].reverse().find((g) => !at.group || g.name === at.group);
        if (!group) fail('notinlane[...] needs an enclosing swimlanes[...]');
        for (const name of at.names) this.findLane(name, at.group, scope, 'notinlane');
        if ((scope.memberships || [scope.lane]).some(id => id && group.lanes.includes(id) && at.names.includes(this.partitionById.get(id).label))) fail('inlane and notinlane name the same partition');
        scope.excludes.push({ group, names: at.names });
      }
      if (ast.attrs.some((a) => a.kind === 'activityFinal')) scope.activityFinal = true;

      let body = this.build(ast.body, scope);
      for (const at of ast.attrs) {
        if (at.kind === 'interrupt' || at.kind === 'accept') body = this.events(body, at, scope);
        else if (at.kind === 'expansion') {
          const r = this.addRegion('structured', at.name, [...body.nodes], [...body.regions]);
          r.mode = at.mode;
          body.tree = { t: 'region', region: r.id, body: body.tree };
          body.regions.push(r.id);
        }
        else if (at.kind === 'catch') body = this.catches(body, at, scope);
      }
      for (const ex of scope.excludes) {
        for (const id of body.nodes) {
          const n = this.nodeById.get(id);
          if (n.lane && ex.group.lanes.includes(n.lane) && ex.names.includes(this.partitionById.get(n.lane).label)) {
            fail(`${n.label || n.id} is placed in "${this.partitionById.get(n.lane).label}" but notinlane excludes it`);
          }
        }
      }
      return body;
    }

    /** interrupt[e: handler] (interruptible region) and accept[e: handler]. */
    events(body, at, scope) {
      const interrupt = at.kind === 'interrupt';
      if (body.empty) fail(`${at.kind}[...] needs a body with at least one action`);
      if (body.pending) fail(`A fork(...) inside ${at.kind}[...] must be joined first`);
      const triggers = [];
      const nodes = [...body.nodes];
      const regions = [...body.regions];
      let exits = [...body.exits];
      const accepts = [];
      for (const h of at.handlers) {
        const accept = this.interaction(h.event, scope, 'accept');
        accepts.push(accept.id);
        const handler = this.build(h.body, scope);
        if (handler.pending) fail(`A fork(...) in the ${at.kind} handler must be joined`);
        if (handler.empty) exits.push({ ref: accept.id, kind: interrupt ? 'interrupt' : 'control' });
        else {
          this.addEdge(accept.id, handler.entry, { kind: interrupt ? 'interrupt' : 'control' });
          exits.push(...handler.exits);
          nodes.push(...handler.nodes);
          regions.push(...handler.regions);
        }
        nodes.push(accept.id);
        triggers.push({ accept: accept.id, handler: handler.empty ? null : handler.tree });
      }
      let region = null;
      if (interrupt) {
        region = this.addRegion('interruptible', '', [...body.nodes, ...accepts], [...body.regions]);
        region.interruptTriggers = accepts.slice();
        regions.push(region.id);
      }
      let tail = null;
      if (exits.length > 1) {
        tail = this.addNode('merge', '', {}, scope);
        nodes.push(tail.id);
        this.connect(exits, tail.id);
        exits = [{ ref: tail.id }];
      }
      return {
        tree: { t: 'events', region: region && region.id, body: body.tree, triggers, tail: tail && tail.id },
        entry: body.entry, exits, pending: false, nodes, regions
      };
    }

    /** catch["E": handler] — protected node, exception handler, exception edge. */
    catches(body, at, scope) {
      if (body.empty) fail('catch[...] needs a protected body with at least one action');
      if (body.pending) fail('A fork(...) inside catch[...] must be joined first');
      const nodes = [...body.nodes];
      const regions = [...body.regions];
      const singleNode = body.tree.t === 'node' && ['action', 'call', 'send', 'accept'].includes(this.kindOf(body.entry));
      let protectedRef, protectedTree;
      if (singleNode) {
        protectedRef = body.entry;
        protectedTree = body.tree;
      } else {
        const r = this.addRegion('structured', '«structured»', [...body.nodes], [...body.regions]);
        regions.push(r.id);
        protectedRef = r.id;
        protectedTree = { t: 'region', region: r.id, body: body.tree };
      }
      const handlers = [];
      for (const h of at.handlers) {
        const f = this.build(h.body, scope);
        if (f.empty) fail(`catch["${h.event}": ...] needs a handler body with at least one action`);
        if (f.pending) fail(`A fork(...) in the "${h.event}" handler must be joined`);
        nodes.push(...f.nodes);
        regions.push(...f.regions);
        const pin = { id: `x.${h.event}.${this.counters.e + 1}`, name: '', type: h.event, dir: 'in', role: 'exception', side: 'left' };
        let target, tree;
        if (f.tree.t === 'node' && isActionLike(this.nodeById.get(f.entry))) {
          const n = this.nodeById.get(f.entry);
          pin.id = `${n.id}.exception.${h.event}`;
          n.pins = [...(n.pins || []), pin];
          target = n.id;
          tree = f.tree;
        } else {
          const r = this.addRegion('structured', '«structured»', [...f.nodes], [...f.regions]);
          pin.id = `${r.id}.exception.${h.event}`;
          r.pins = [pin];
          regions.push(r.id);
          target = r.id;
          tree = { t: 'region', region: r.id, body: f.tree };
        }
        this.addEdge(protectedRef, target, { kind: 'exception', label: h.event, targetPin: pin.id });
        handlers.push({ tree, target, continues: f.exits.length > 0 });
      }
      // The protected node completes normally if its body continues, or if a handler finishes
      // (UML: the handler's completion stands in for the protected node). When the body and
      // every handler terminate, nothing can follow the catch.
      const continues = body.exits.length > 0 || handlers.some((h) => h.continues);
      return {
        tree: { t: 'catch', protected: protectedTree, protectedRef, handlers },
        entry: protectedRef, exits: continues ? [{ ref: protectedRef }] : [], pending: false, nodes, regions
      };
    }

    // ---------------- whole diagram ----------------
    finish(ast) {
      const scope = { lane: null, groups: [], excludes: [], activityFinal: false };
      const main = this.build(ast, scope);
      const initial = this.single(this.addNode('initial', '', {}, null));
      let whole = this.seq(initial, main);
      if (whole.pending) {
        fail('The diagram ends with unsynchronised fork branches. Add ">> join" or end every branch with 0.');
      }
      if (whole.exits.length) {
        // Top-level continuation (C / ©) continues into the enclosing process. The assignment
        // says it must not be drawn as a final node, so the open flow ends in a labelled
        // UML connector instead of an Activity Final.
        whole = this.seq(whole, this.single(this.addNode('connector', 'C', { continuation: true }, null)));
      }
      this.model.layoutTree = whole.tree;
      this.resolveInlineObjectFlows();
      this.addMetadataObjectFlows();
      this.addMetadataNotes();
      this.orderDimensionPartitions();
      this.checkPartitions();
      return this.model;
    }

    /** Edges touching an object node become object flows; attach them to matching pins. */
    resolveInlineObjectFlows() {
      for (const e of this.model.edges) {
        const a = this.nodeById.get(e.source), b = this.nodeById.get(e.target);
        if (!a || !b || (!isObjectLike(a) && !isObjectLike(b))) continue;
        if (e.kind !== 'control') continue;
        e.kind = 'object';
        e.flowStyle = 'inline';
        const [action, object, dir, field] = isObjectLike(b) ? [a, b, 'out', 'sourcePin'] : [b, a, 'in', 'targetPin'];
        const pins = (action.pins || []).filter((p) => p.dir === dir && p.role !== 'exception' && p.role !== 'value');
        if (!pins.length) continue; // shorthand notation: object flow straight to the action
        const key = (s) => String(s || '').toLowerCase();
        const byName = pins.filter((p) => key(p.name) === key(object.label) || key(p.name) === key(object.interaction) || (p.type && key(p.type) === key(object.type || object.label)));
        const chosen = byName.length === 1 ? byName[0] : pins.length === 1 ? pins[0] : null;
        if (!chosen) {
          fail(`${action.label}: cannot tell which ${dir === 'out' ? 'output' : 'input'} pin carries "${object.label}" (pins: ${pins.map((p) => p.name).join(', ')}). Name one pin "${object.label}".`);
        }
        e[field] = chosen.id;
      }
    }

    nodeForInteraction(ref, what) {
      const usage = this.model.nodes.find(n => n.usageId === ref);
      if (usage) return usage;
      const list = this.byInteraction.get(ref);
      if (list && list.length) {
        if (list.length > 1) fail(what + ': ambiguous interaction ' + ref + ', specify a usage ID or ' + ref + '#2');
        return this.nodeById.get(list[0]);
      }
      if (this.nodeById.has(ref)) return this.nodeById.get(ref);
      return fail(`${what}: "${ref}" is not an interaction used in the process algebra`);
    }

    findPin(node, name, dir, what) {
      if (!name) {
        const pins = (node.pins || []).filter((p) => p.dir === dir && !p.role);
        if (pins.length === 1) return pins[0];
        return fail(`${what}: ${node.label} needs "${dir === 'out' ? 'fromPin' : 'toPin'}" (${pins.length} ${dir === 'out' ? 'output' : 'input'} pins)`);
      }
      const pin = (node.pins || []).find((p) => p.dir === dir && p.name === name);
      if (!pin) {
        const have = (node.pins || []).filter((p) => p.dir === dir).map((p) => p.name);
        fail(`${what}: ${node.label} has no ${dir === 'out' ? 'output' : 'input'} pin "${name}" (declared: ${have.join(', ') || 'none'}). Declare it in "${dir === 'out' ? 'outputs' : 'inputs'}".`);
      }
      return pin;
    }

    addMetadataObjectFlows() {
      const shared = new Map();
      const links = new Set();
      this.ctx.objectFlows.forEach((flow, i) => {
        const what = `objectFlows[${i}]`;
        if (!flow || typeof flow !== 'object') fail(`${what} must be an object`);
        const from = this.nodeForInteraction(flow.from, what);
        const to = this.nodeForInteraction(flow.to, what);
        const outPin = this.findPin(from, flow.fromPin, 'out', what);
        const inPin = this.findPin(to, flow.toPin, 'in', what);
        if (flow.object == null) {
          this.addEdge(from.id, to.id, { kind: 'object', sourcePin: outPin.id, targetPin: inPin.id, flowStyle: 'side' });
          return;
        }
        const spec = typeof flow.object === 'string' ? { label: flow.object } : flow.object;
        const kind = KIND_ALIASES[spec.kind] || spec.kind || 'object';
        if (!OBJECT_KINDS.includes(kind)) fail(`${what}: object kind must be one of ${OBJECT_KINDS.join(', ')}`);
        const props = { placement: 'side', objectFlowOf: [from.id, to.id] };
        if (spec.type) props.type = spec.type;
        if (spec.state) props.state = spec.state;
        const obj = (spec.id && shared.get(spec.id)) || this.addNode(kind, spec.label || outPin.name, props, { lane: from.lane || null });
        if (spec.id) {
          if (obj.kind !== kind || obj.type !== spec.type || (spec.label && obj.label !== spec.label)) fail('Conflicting shared object ' + spec.id);
          obj.objectId = spec.id;
          shared.set(spec.id, obj);
        }
        const link = (...ids) => { const key = JSON.stringify(ids); if (links.has(key)) return false; links.add(key); return true; };
        if (link(from.id, outPin.id, obj.id)) this.addEdge(from.id, obj.id, { kind: 'object', sourcePin: outPin.id, flowStyle: 'side' });
        if (link(obj.id, to.id, inPin.id)) this.addEdge(obj.id, to.id, { kind: 'object', targetPin: inPin.id, flowStyle: 'side' });
      });
    }

    addMetadataNotes() {
      this.ctx.notes.forEach((note, i) => {
        if (!note || typeof note.text !== 'string' || !note.text.trim()) fail(`notes[${i}] needs a "text"`);
        const attachTo = note.attachTo ? this.nodeForInteraction(note.attachTo, `notes[${i}]`).id : undefined;
        this.model.notes.push({ id: this.nextId('q'), text: note.text, attachTo });
      });
    }

    checkPartitions() {
      const parts = this.model.partitions;
      if (!parts.length) {
        if (this.model.nodes.some((n) => n.lane)) fail('Lanes are assigned but no swimlanes[...] are declared');
        return;
      }
      for (const n of this.model.nodes) {
        const lane = n.lane && this.partitionById.get(n.lane);
        if (lane && lane.children.length) {
          if (isActionLike(n) || isObjectLike(n)) fail(`${n.label}: partition "${lane.label}" is divided into ${lane.children.map((c) => this.partitionById.get(c).label).join(', ')}; choose one with inlane[...]`);
          delete n.lane;
        }
        if (!n.lane && (isActionLike(n) || (isObjectLike(n) && n.placement !== 'side'))) {
          fail(`${n.label}: every action must be inside a partition when swimlanes are used (use inlane[...] or "lane" in its definition)`);
        }
      }
      for (const p of parts) delete p.children;
    }
  }

  // Edges in the native model and editor have different endpoint names.
  const startOf = edge => edge.from ?? edge.source;
  const endOf = edge => edge.to ?? edge.target;
  function exitsFor(model, region) {
    const inside = new Set(region.members);
    return model.edges.filter(e => inside.has(startOf(e)) && !inside.has(endOf(e)) &&
      (e.kind === 'control' || (e.kind === 'interrupt' && e.interruptRegionId === region.id)));
  }

  function bindExit(model, record) {
    const { regionId, triggerId, edgeId, from, to } = record;
    const region = model.regions.find(r => r.id === regionId && r.kind === 'interruptible');
    if (!region?.interruptTriggers?.includes(triggerId)) fail('Unknown interrupt trigger in ' + regionId);
    const exits = exitsFor(model, region);
    const previous = exits.find(e => e.interruptTriggerId === triggerId);
    const next = exits.find(e => e.id === edgeId && startOf(e) === from && endOf(e) === to);
    if (!previous || !next || (next !== previous && next.kind !== 'control')) {
      fail('Invalid or occupied interrupt exit: ' + edgeId);
    }
    previous.kind = 'control';
    delete previous.interruptRegionId;
    delete previous.interruptTriggerId;
    next.kind = 'interrupt';
    next.interruptRegionId = regionId;
    next.interruptTriggerId = triggerId;
  }
  AD.interrupts = { exitsFor, bindExit };

  function buildActivityDiagram(ast, context) {
    const model = new Builder(context).finish(ast);
    for (const region of model.regions) {
      for (const id of region.interruptTriggers || []) {
        const edge = model.edges.find(e => e.source === id && e.kind === 'interrupt');
        if (edge) {
          edge.interruptRegionId = region.id;
          edge.interruptTriggerId = id;
        }
      }
    }
    const records = context?.interruptExits ?? [];
    if (!Array.isArray(records)) fail('interruptExits must be an array');
    // Only explicit designations mark exits. Observations alone remain ordinary flows.
    for (const region of model.regions) for (const triggerId of region.interruptTriggers || []) {
      const trigger = model.nodes.find(n => n.id === triggerId);
      for (const condition of trigger?.triggers || []) {
        if (condition.scope === 'region') region.regionInterrupt = true;
        if (!condition.interruptExit || records.some(r => r.triggerId === triggerId)) continue;
        const edge = model.edges.find(e => e.id === condition.interruptExit);
        if (!edge) fail('Unknown interrupt exit: ' + condition.interruptExit);
        bindExit(model, { regionId: region.id, triggerId, edgeId: edge.id, from: edge.source, to: edge.target });
      }
    }
    const seen = new Set();
    for (const record of records) {
      if (!record || seen.has(record.triggerId)) fail('Missing or duplicate interrupt binding');
      seen.add(record.triggerId);
      bindExit(model, record);
    }
    return model;
  }

  AD.BuildError = BuildError;
  AD.buildActivityDiagram = buildActivityDiagram;
  AD.kinds = { ACTION_KINDS, OBJECT_KINDS, CONTROL_KINDS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
