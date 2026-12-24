/*
 * examples.js — example inputs, grouped by the assignment's evaluation categories.
 * Each example: { category, name, pa, context }. `context` is the Interaction
 * definitions JSON. Tests T1..T15 are the cases listed in assignment.md §10.
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});

  const orders = { i1: 'Receive Order', i2: 'Validate Payment', i3: 'Ship Product', i4: 'Send Invoice', i5: 'Close Order', i6: 'Archive Order' };

  AD.examples = [
    // ---- 1 Basic actions ----
    { category: '1 · Basic actions', name: 'T1 Basic sequential flow', pa: 'i1 . i2 . i3 . ◉', context: { interactions: orders } },
    { category: '1 · Basic actions', name: 'Sequence continuing into the enclosing process (C)', pa: 'i1 . i2 . i3 . C', context: { interactions: { i1: 'Receive Order', i2: 'Validate Payment of the Customer Order with the Bank', i3: 'Ship Product' } } },

    // ---- 2 Decisions and loops ----
    { category: '2 · Decisions and loops', name: 'T2 Alternative branches', pa: 'i1 . (\n  ((i2 . C) alt (i3 . C))\n  >>\n  (i4 . ◉)\n)', context: { interactions: { i1: 'Check Stock', i2: 'Reserve Items', i3: 'Back-order Items', i4: 'Confirm Order' } } },
    { category: '2 · Decisions and loops', name: 'T3 Guarded alternative', pa: '(i1 . C) alt [approved, rejected] (i2 . C)', context: { interactions: { i1: 'Approve Request', i2: 'Reject Request' } } },
    { category: '2 · Decisions and loops', name: 'Loop with bounds and guard', pa: 'i1 . C >> (loop(1,3)[retry]: i2 . i3 . C) >> i4 . C', context: { interactions: { i1: 'Open Connection', i2: 'Send Request', i3: 'Wait for Reply', i4: 'Close Connection' } } },
    { category: '2 · Decisions and loops', name: 'Decision with an empty branch', pa: 'i1 . ((i2 . C) alt [gift wrap, no wrap] C) >> i3 . C', context: { interactions: { i1: 'Pick Items', i2: 'Wrap Gift', i3: 'Pack Parcel' } } },

    // ---- 3 Concurrency ----
    { category: '3 · Concurrency', name: 'T4 Parallel execution', pa: '((i1 . C) par (i2 . C))\n>>\n(i3 . ◉)', context: { interactions: { i1: 'Prepare Invoice', i2: 'Pack Items', i3: 'Dispatch Order' } } },
    { category: '3 · Concurrency', name: 'T5 Fork and join (3 branches)', pa: 'fork(i1 . C, i2 . C, i3 . C)\n>>\njoin\n>>\n(i4 . ◉)', context: { interactions: { i1: 'Book Flight', i2: 'Book Hotel', i3: 'Rent Car', i4: 'Send Itinerary' } } },
    { category: '3 · Concurrency', name: 'T6 Conditional join', pa: 'fork(i1 . C, i2 . C)\n>>\njoin[ready]\n>>\n(i3 . ◉)', context: { interactions: { i1: 'Warm Up Engine', i2: 'Load Cargo', i3: 'Depart' } } },
    { category: '3 · Concurrency', name: 'T13 Nested expressions', pa: 'i1 . (\n  ((i2 . C) alt (i3 . C))\n  >>\n  ((i4 . C) par (i5 . C))\n  >>\n  (i6 . ◉)\n)', context: { interactions: { i1: 'Receive Order', i2: 'Pay by Card', i3: 'Pay by Invoice', i4: 'Pack Items', i5: 'Print Label', i6: 'Ship Parcel' } } },
    { category: '3 · Concurrency', name: 'Flow final vs activity final', pa: 'fork(i1 . 0, i2 . ◉, ([activityFinal]: i3 . ◉))', context: { interactions: { i1: 'Log Event', i2: 'Notify Monitor', i3: 'Shut Down System' } } },

    // ---- 4 Swimlanes ----
    { category: '4 · Swimlanes', name: 'T7 Swimlanes', pa: '([swimlanes["Customer", "System"]]:\n  ([inlane["Customer"]]: i1 . C)\n  >>\n  ([inlane["System"]]: i2 . C)\n  >>\n  ([inlane["Customer"]]: i3 . ◉)\n)', context: { interactions: { i1: 'Enter Credentials', i2: 'Verify Credentials', i3: 'Open Dashboard' } } },
    { category: '4 · Swimlanes', name: 'Lanes with decision and parallel work', pa: '([swimlanes["Customer", "Sales", "Warehouse"]]:\n  ([inlane["Customer"]]: i1 . C)\n  >> ([inlane["Sales"]]: i2 . ((i3 . C) alt [approved, rejected] (i4 . ◉)))\n  >> ((([inlane["Warehouse"]]: i5 . C)) par (([inlane["Sales"]]: i6 . C)))\n  >> ([inlane["Customer"]]: i7 . C)\n)', context: { interactions: { i1: 'Place Order', i2: 'Check Credit', i3: 'Approve Order', i4: 'Reject Order', i5: 'Pick and Pack', i6: 'Issue Invoice', i7: 'Receive Goods' } } },
    { category: '4 · Swimlanes', name: 'Nested partitions (named group)', pa: '([swimlanes["Customer", "Shop"]]:\n  ([inlane["Customer"]]: i1 . C)\n  >> ([inlane["Shop"]]: ([swimlanes["Sales", "Warehouse"]]:\n        ([inlane["Sales"]]: i2 . C) >> ([inlane["Warehouse"]]: i3 . C)))\n  >> ([inlane["Customer"]]: i4 . C)\n)', context: { interactions: { i1: 'Order Online', i2: 'Confirm Order', i3: 'Ship Order', i4: 'Receive Parcel' } } },
    { category: '4 · Swimlanes', name: 'Object partitions: swimlanes[object]', pa: '([swimlanes["Company": object]]: i1 . i2 . i3 . C)', context: { interactions: { i1: { label: 'Request Quote', lane: 'Buyer' }, i2: { label: 'Prepare Quote', lane: 'Supplier' }, i3: { label: 'Accept Quote', lane: 'Buyer' } } } },
    { category: '4 · Swimlanes', name: 'notinlane restriction', pa: '([swimlanes["Clerk", "Manager"]]:\n  ([inlane["Clerk"]]: i1 . C) >> ([notinlane["Clerk"]]: i2 . C)\n)', context: { interactions: { i1: 'Fill in Expense Form', i2: 'Approve Expense' } } },
    { category: '4 · Swimlanes', name: 'Partition dimensions (Role × Phase)', pa: '([swimlanes["Role": "Customer", "Warehouse"], swimlanes["Phase": "Planning", "Delivery"]]:\n  ([inlane["Role": "Customer"], inlane["Phase": "Planning"]]: i1 . C)\n  >> ([inlane["Role": "Warehouse"], inlane["Phase": "Planning"]]: i2 . C)\n  >> ([inlane["Role": "Warehouse"], inlane["Phase": "Delivery"]]: i3 . ((i4 . C) alt [paid, unpaid] (i5 . C)))\n  >> ([inlane["Role": "Customer"], inlane["Phase": "Delivery"]]: i6 . C)\n)', context: { interactions: { i1: 'Submit Order', i2: 'Reserve Stock', i3: 'Check Payment', i4: 'Ship Parcel', i5: 'Hold Parcel', i6: 'Receive Parcel' } } },
    { category: '4 · Swimlanes', name: 'Partition dimensions with notinlane', pa: '([swimlanes["Role": "Customer", "Warehouse"], swimlanes["Phase": "Planning", "Delivery"]]:\n  ([inlane["Customer"], inlane["Planning"]]: i1 . C)\n  >> ([notinlane["Role": "Customer"], inlane["Phase": "Delivery"]]: i2 . i3 . C)\n)', context: { interactions: { i1: 'Submit Request', i2: 'Process Request', i3: 'Send Confirmation' } } },

    // ---- 5 Object flows ----
    { category: '5 · Object flows', name: 'Object node between pins', pa: 'i1 . o1 . i2 . C', context: { interactions: { i1: { label: 'Write Report', outputs: ['report : Report'] }, o1: { label: 'report', kind: 'object', type: 'Report', state: 'draft' }, i2: { label: 'Review Report', inputs: ['report : Report'] } } } },
    { category: '5 · Object flows', name: 'Several pins and object flows', pa: 'i1 . i2 . i3 . C', context: {
      interactions: {
        i1: { label: 'Take Order', outputs: ['order : Order', 'invoice : Invoice'] },
        i2: { label: 'Collect Payment', inputs: ['invoice : Invoice'] },
        i3: { label: 'Ship Order', inputs: ['order : Order'] }
      },
      objectFlows: [
        { from: 'i1', fromPin: 'invoice', to: 'i2', toPin: 'invoice', object: { label: 'invoice', type: 'Invoice' } },
        { from: 'i1', fromPin: 'order', to: 'i3', toPin: 'order', object: { label: 'order', type: 'Order', state: 'paid' } }
      ]
    } },
    { category: '5 · Object flows', name: 'Data store and central buffer', pa: 'i1 . o1 . i2 . o2 . i3 . C', context: { interactions: { i1: 'Register Patient', o1: { label: 'Patient Records', kind: 'dataStore' }, i2: 'Schedule Visit', o2: { label: 'Appointment', kind: 'centralBuffer' }, i3: 'Notify Doctor' } } },

    // ---- 6 Special actions ----
    { category: '6 · Special actions', name: 'T11 Process reference', pa: 'ref PaymentProcess >> (i1 . ◉)', context: { interactions: { i1: 'Print Receipt' } } },
    { category: '6 · Special actions', name: 'Accept, send, call, time event', pa: 'i1 . C >> ref VerifyOrder >> i2 . i3 . i4 . C', context: { interactions: { i1: { label: 'Order Received', kind: 'accept' }, VerifyOrder: 'Verify Order', i2: { label: 'Notify Customer', kind: 'send' }, i3: { label: 'after 24 h', kind: 'acceptTime' }, i4: 'Archive Order' } } },
    { category: '6 · Special actions', name: 'T9 Accept event', pa: '([accept[i2: i3 . C]]:\n  i1 . C\n)', context: { interactions: { i1: 'Process Orders', i2: 'Shift Ended', i3: 'Print Daily Report' } } },

    // ---- 7 Advanced regions ----
    { category: '7 · Advanced regions', name: 'T8 Interruptible region', pa: '([interrupt[i3: i4 . C]]:\n  i1 . i2 . C\n)', context: { interactions: { i1: 'Process Order', i2: 'Complete Order', i3: 'Cancel Request', i4: 'Roll Back Changes' } } },
    { category: '7 · Advanced regions', name: 'T10 Exception handling', pa: '([catch["PaymentError": i2 . C]]:\n  raise["PaymentError"]\n)', context: { interactions: { i2: 'Refund Customer' } } },
    { category: '7 · Advanced regions', name: 'Exception handlers (two exceptions)', pa: '([catch["DataError": i3 . C, "Timeout": i4 . i5 . C]]: i1 . i2 . C) >> i6 . C', context: { interactions: { i1: 'Load Data', i2: 'Transform Data', i3: 'Log Data Error', i4: 'Wait 5 Minutes', i5: 'Schedule Retry', i6: 'Publish Result' } } },
    { category: '7 · Advanced regions', name: 'T12 Activity final attribute', pa: '([activityFinal]: i1 . ◉)', context: { interactions: { i1: 'Emergency Stop' } } },
    { category: '7 · Advanced regions', name: 'Interrupt around a loop', pa: '([interrupt[i4: i5 . C]]: i1 . C >> (loop[more items]: i2 . C) >> i3 . C)', context: { interactions: { i1: 'Start Scan', i2: 'Scan Item', i3: 'Total Bill', i4: 'Customer Leaves', i5: 'Void Transaction' } } },

    // ---- Notes ----
    { category: 'Annotations', name: 'Notes attached to actions', pa: 'i1 . i2 . C', context: { interactions: { i1: { label: 'Validate Input', note: 'Rejects empty fields and malformed e-mail addresses.' }, i2: 'Save Record' }, notes: [{ text: 'Data stored for 7 years', attachTo: 'i2' }] } },

    { category: 'GHIP · Interrupts', name: 'Two exits, one interrupt',
      pa: '([interrupt[i3: i4 . C]]: i1 . i1 . C) >> i5 . C',
      context: {
        interactions: { i1: 'Check', i3: 'Cancel', i4: 'Recover', i5: 'Finish' },
        interruptExits: [{ regionId: 'r1', triggerId: 'n3', edgeId: 'e3', from: 'n2', to: 'n5' }]
      } },

    { category: 'GHIP', name: 'Nested recovery', pa: '([interrupt[i4: ref Recover]]: ([accept[i2: i3]]: ([catch["Fault": i5]]: i1 >> i6)))',
      context: { interactions: { i1: 'Process', i2: 'Report', i3: 'Log', i4: 'Cancel', i5: 'Repair' },
        activityEdits: [{ key: 'regions', id: 'r2', values: { regionInterrupt: true } }] } },
    { category: 'GHIP', name: 'Three choices and conditional join',
      pa: '((i1) alt[yes,no,else] (i2 . 0) alt (i3)) >> fork(i4, i5) >> join[ready] >> ([activityFinal]: i6 . ◉)',
      context: { interactions: { i1: 'Approve', i2: 'Stop', i3: 'Defer', i4: 'Pay', i5: 'Pack', i6: 'Ship' } } },
    { category: 'GHIP', name: 'Orders expansion and shared buffer',
      pa: '([expansion[parallel,"orders"]]: i1 >> i1 >> i2)',
      context: {
        interactions: { i1: { label: 'Produce', outputs: ['order : Order'] }, i2: { label: 'Consume', inputs: ['order : Order'] } },
        uses: [{ id: 'first', interaction: 'i1', occurrence: 1 }, { id: 'second', interaction: 'i1', occurrence: 2 }],
        objectFlows: ['first','second'].map(from => ({ from, to: 'i2', object: { id: 'queue', kind: 'centralBuffer', label: 'Orders', type: 'Order' } })),
        notes: [{ text: 'Second producer', attachTo: 'second' }],
        activityEdits: [{ key: 'regions', id: 'r1', values: { pins: [
          { id: 'inOrders', dir: 'in', side: 'left', name: 'orders', collection: 'Orders', element: 'Order' },
          { id: 'outOrders', dir: 'out', side: 'right', name: 'results', collection: 'Results', element: 'Result' },
        ] } }],
      } },
    { category: 'GHIP', name: 'Allocated partitions',
      pa: '([swimlanes["Role": "Customer", "Warehouse"], swimlanes["Phase": "Planning", "Delivery"]]: ([inlane["Customer"], inlane["Planning"]]: i1) >> ([notinlane["Role": "Customer"], inlane["Delivery"]]: i2))',
      context: { interactions: { i1: 'Request', i2: 'Ship' }, activityEdits: [{ key: 'lanes', id: 'p2', values: { allocation: 'B1' } }] } },

    // ---- Invalid input ----
    { category: 'Invalid input (expected errors)', name: 'T15 Unclosed fork', pa: 'fork(i1 . C, i2 . C', context: {} },
    { category: 'Invalid input (expected errors)', name: 'Mixed operators without parentheses', pa: 'i1 . C >> i2 . C alt i3 . C', context: {} },
    { category: 'Invalid input (expected errors)', name: 'Sequence-diagram syntax', pa: '(opt[x > 0]: i1 . C)', context: {} },
    { category: 'Invalid input (expected errors)', name: 'Fork without join', pa: 'fork(i1 . C, i2 . C) >> i3 . C', context: {} }
  ];

  /** A positioned model written by hand: what another group would supply. */
  AD.examples.sampleModel = {
    version: 1,
    nodes: [
      { id: 'start', kind: 'initial', x: 220, y: 40 },
      { id: 'a1', kind: 'action', label: 'Receive Order', x: 220, y: 110, pins: [{ id: 'a1.out', name: 'order', type: 'Order', dir: 'out', side: 'bottom' }] },
      { id: 'obj', kind: 'object', label: 'order', type: 'Order', x: 220, y: 200 },
      { id: 'a2', kind: 'action', label: 'Check Order', x: 220, y: 290, pins: [{ id: 'a2.in', name: 'order', dir: 'in', side: 'top' }] },
      { id: 'd', kind: 'decision', x: 220, y: 370 },
      { id: 'a3', kind: 'send', label: 'Send Confirmation', x: 110, y: 450 },
      { id: 'a4', kind: 'call', label: 'Handle Rejection', x: 340, y: 450 },
      { id: 'm', kind: 'merge', x: 220, y: 530 },
      { id: 'end', kind: 'activityFinal', x: 220, y: 600 }
    ],
    edges: [
      { id: 'e1', kind: 'control', source: 'start', target: 'a1' },
      { id: 'e2', kind: 'object', source: 'a1', target: 'obj', sourcePin: 'a1.out' },
      { id: 'e3', kind: 'object', source: 'obj', target: 'a2', targetPin: 'a2.in' },
      { id: 'e4', kind: 'control', source: 'a2', target: 'd' },
      { id: 'e5', kind: 'control', source: 'd', target: 'a3', guard: '[valid]' },
      { id: 'e6', kind: 'control', source: 'd', target: 'a4', guard: '[invalid]' },
      { id: 'e7', kind: 'control', source: 'a3', target: 'm' },
      { id: 'e8', kind: 'control', source: 'a4', target: 'm' },
      { id: 'e9', kind: 'control', source: 'm', target: 'end' }
    ],
    regions: [],
    partitions: [],
    notes: [{ id: 'note1', text: 'Coordinates in this model were written by hand.', x: 470, y: 200, attachTo: 'obj' }]
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
