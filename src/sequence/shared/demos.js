/**
 * Built-in RawDiagram presets demonstrating both:
 *  1. Original auto-ordering sample (sample-raw.json)
 *  2. Full UML 2.5.1 notation showcase (all 8 message arrow types, roles, activations,
 *     combined fragments with operand dividers/guards, ignore/consider, and ref frames)
 *  3. Nested Login & Retry flow with auto lifeline placement
 */

import hierarchyOrder from "./hierarchy-order.json";
import sampleRaw from "./sample-raw.json";
import sixElevenRaw from "./six-eleven.json";
import prettyWorkflow from "../pretty/workflow.json";
import prettyMessages from "../pretty/messages.json";
import prettyFragments from "../pretty/fragments.json";
import { prettyToRaw } from "../pretty/adapter.js";

export const BUILTIN_DEMOS = [
  {
    id: "demo-sequence-1",
    name: "1. Auto-Ordering Sample (Default)",
    raw: sampleRaw,
  },
  {
    id: "uml-25-showcase",
    name: "2. UML 2.5.1 Full Showcase (All 8 Arrows + Fragments + Ref)",
    raw: {
      diagramId: "uml-25-showcase",
      title: "Order Processing & Worker Lifecycle",
      showFrame: true,
      lifelines: [
        { id: "AuditBus", label: "AuditBus", role: "boundary" },
        { id: "Client", label: "Client", role: "actor" },
        { id: "Worker", label: "Worker", role: "entity" },
        { id: "Controller", label: "Controller", role: "control" },
      ],
      messages: [
        {
          id: "m_found",
          interaction: "externalTrigger",
          label: "externalTrigger(req)",
          sender: "",
          receiver: "Client",
          type: "found",
        },
        {
          id: "m_sync",
          interaction: "submitJob",
          label: "submitJob(jobId)",
          sender: "Client",
          receiver: "Controller",
          type: "synchronous",
        },
        {
          id: "m_self",
          interaction: "validatePayload",
          label: "validatePayload()",
          sender: "Controller",
          receiver: "Controller",
          type: "self",
        },
        {
          id: "m_create",
          interaction: "spawnWorker",
          label: "«create» spawn(cfg)",
          sender: "Controller",
          receiver: "Worker",
          type: "create",
        },
        {
          id: "m_async",
          interaction: "emitEvent",
          label: "emitEvent(STARTED)",
          sender: "Controller",
          receiver: "AuditBus",
          type: "asynchronous",
        },
        {
          id: "m_reply_ok",
          interaction: "accepted",
          label: "202 Accepted",
          sender: "Controller",
          receiver: "Client",
          type: "reply",
        },
        {
          id: "m_reply_err",
          interaction: "rejected",
          label: "400 Invalid",
          sender: "Controller",
          receiver: "Client",
          type: "reply",
        },
        {
          id: "m_destroy",
          interaction: "shutdown",
          label: "shutdown()",
          sender: "Controller",
          receiver: "Worker",
          type: "destroy",
        },
        {
          id: "m_lost",
          interaction: "droppedPacket",
          label: "droppedPacket()",
          sender: "AuditBus",
          receiver: "",
          type: "lost",
        },
      ],
      fragments: [
        {
          id: "frag_alt_result",
          type: "alt",
          origin: "generated",
          messageIds: ["m_reply_ok", "m_reply_err"],
          interactions: [],
          operands: [
            { guard: "valid", messageIds: ["m_reply_ok"] },
            { guard: "else", messageIds: ["m_reply_err"] },
          ],
        },
        {
          id: "frag_ignore_audit",
          type: "ignore",
          origin: "generated",
          messageIds: ["m_async"],
          interactions: ["heartbeat", "metrics"],
        },
      ],
      activations: [
        {
          id: "act_ctrl_main",
          lifeline: "Controller",
          startMessageId: "m_sync",
          endMessageId: "m_destroy",
          level: 0,
        },
        {
          id: "act_ctrl_self",
          lifeline: "Controller",
          startMessageId: "m_self",
          endMessageId: "m_self",
          level: 1,
        },
      ],
      references: [
        {
          id: "ref_metrics",
          label: "FlushAuditMetrics",
          lifelineIds: ["Controller", "AuditBus"],
          afterMessageId: "m_lost",
        },
      ],
    },
  },
  {
    id: "login-retry-flow",
    name: "3. Login & Retry Flow (Nested loop + opt + alt + ref)",
    raw: {
      diagramId: "login-retry-flow",
      title: "Login and Retry Flow",
      showFrame: true,
      lifelines: [
        { id: "UserDB", label: "UserDB", role: "database" },
        { id: "Client", label: "Client", role: "actor" },
        { id: "AuthService", label: "AuthService", role: "control" },
      ],
      messages: [
        {
          id: "m1",
          interaction: "login",
          label: "login(user, pwd)",
          sender: "Client",
          receiver: "AuthService",
          type: "synchronous",
        },
        {
          id: "m2",
          interaction: "verify",
          label: "verify(user, hash)",
          sender: "AuthService",
          receiver: "UserDB",
          type: "synchronous",
        },
        {
          id: "m3",
          interaction: "verifyResult",
          label: "ok : boolean",
          sender: "UserDB",
          receiver: "AuthService",
          type: "reply",
        },
        {
          id: "m4",
          interaction: "issueToken",
          label: "issueToken()",
          sender: "AuthService",
          receiver: "Client",
          type: "reply",
          guard: "ok",
        },
        {
          id: "m5",
          interaction: "authFailed",
          label: "raise AuthFailed",
          sender: "AuthService",
          receiver: "Client",
          type: "asynchronous",
        },
      ],
      fragments: [
        {
          id: "frag_loop_retry",
          type: "loop",
          label: "loop(1, 3)",
          guard: "retry",
          origin: "generated",
          messageIds: ["m2", "m3"],
          interactions: [],
        },
        {
          id: "frag_alt_outcome",
          type: "alt",
          origin: "generated",
          messageIds: ["m4", "m5"],
          interactions: [],
          operands: [
            { guard: "ok", messageIds: ["m4"] },
            { guard: "not ok", messageIds: ["m5"] },
          ],
        },
      ],
      activations: [
        {
          id: "act_auth",
          lifeline: "AuthService",
          startMessageId: "m1",
          endMessageId: "m5",
          level: 0,
        },
        {
          id: "act_db",
          lifeline: "UserDB",
          startMessageId: "m2",
          endMessageId: "m3",
          level: 0,
        },
      ],
      references: [
        {
          id: "ref_session",
          label: "SessionStart",
          lifelineIds: ["Client", "AuthService"],
          afterMessageId: "m5",
        },
      ],
    },
  },
  {
    id: "comparison-six-eleven",
    name: "4. Six-Lifeline Editing Demo",
    raw: sixElevenRaw,
  },
  {
    id: "pretty-workflow",
    name: "5. Pretty / Workflow (Order Fulfillment)",
    raw: prettyToRaw(prettyWorkflow),
  },
  {
    id: "pretty-messages",
    name: "6. Pretty / Messages (UML Arrows)",
    raw: prettyToRaw(prettyMessages),
  },
  {
    id: "pretty-fragments",
    name: "7. Pretty / Fragments (Nested Operators)",
    raw: prettyToRaw(prettyFragments),
  },
];

export const HIERARCHY_DEMO = hierarchyOrder;
BUILTIN_DEMOS.push({ id: hierarchyOrder.diagramId, name: "8. Hierarchical Order Navigation (ref, alt, par)", raw: hierarchyOrder });
