/**
 * Founder HQ execute dispatcher — status/read siblings must not win over
 * explicit execute tools (notification Test All, USPTO ODP probe).
 * Does not widen Mac runner permissions.
 */
import {
  isHqNotificationTestCommand,
  parseHqNotificationTestCommand,
} from "./notificationTestCenterEngine";

export type HqExecuteFamily = "notification_test" | "ip_odp";
export type HqExecuteOutcome = "status" | "execute" | "rejected";

export type HqExecuteDispatch = {
  family: HqExecuteFamily;
  actionId: string;
  args: Record<string, unknown>;
  outcome: HqExecuteOutcome;
  reply?: string;
};

const STATUS_SIBLING: Record<string, string> = {
  hq_notification_test: "hq_notification_test_status",
  hq_notification_test_all: "hq_notification_test_status",
  hq_notification_test_refresh: "hq_notification_test_status",
  ip_odp_test: "ip_odp_status",
};

const EXECUTE_IDS = new Set(Object.keys(STATUS_SIBLING));

export function hqExecuteStatusSibling(actionId: string): string | undefined {
  return STATUS_SIBLING[actionId];
}

export function parseHqOdpExecuteCommand(command: string): HqExecuteDispatch | null {
  const c = command.trim();
  if (!/\b(odp|open data portal)\b/i.test(c)) return null;
  if (/\bnotifications?\b/i.test(c)) return null;
  const negative = /\b(don'?t|do not|never)\b[\s\S]{0,48}\b(test|probe|send|run)\b/i.test(c)
    || /\b(what would happen|hypothetic|if I)\b/i.test(c);
  const wantsTest = /\b(test|probe|connection test)\b/i.test(c);
  const wantsStatus = /\b(status|what is|what's|whats|show|check)\b/i.test(c);
  if (negative) {
    return {
      family: "ip_odp",
      actionId: "ip_odp_test",
      args: {},
      outcome: "rejected",
      reply: "No USPTO ODP connection test was run (rejected: do-not-send or hypothetical).",
    };
  }
  if (wantsTest) {
    return { family: "ip_odp", actionId: "ip_odp_test", args: {}, outcome: "execute" };
  }
  if (wantsStatus) {
    return { family: "ip_odp", actionId: "ip_odp_status", args: {}, outcome: "status" };
  }
  return null;
}

export function dispatchFounderHqExecuteCommand(command: string): HqExecuteDispatch | null {
  if (isHqNotificationTestCommand(command)) {
    const parsed = parseHqNotificationTestCommand(command);
    if (parsed.mode === "rejected" || (!parsed.execute && parsed.mode !== "status")) {
      return {
        family: "notification_test",
        actionId: "hq_notification_test_all",
        args: {},
        outcome: "rejected",
        reply: parsed.rejectReason || "No notification test was sent.",
      };
    }
    if (!parsed.execute || parsed.mode === "status") {
      return {
        family: "notification_test",
        actionId: "hq_notification_test_status",
        args: {},
        outcome: "status",
      };
    }
    const actionId =
      parsed.mode === "refresh"
        ? "hq_notification_test_refresh"
        : parsed.mode === "all"
          ? "hq_notification_test_all"
          : parsed.mode === "channel"
            ? "hq_notification_test"
            : "hq_notification_test_status";
    const args: Record<string, unknown> =
      parsed.mode === "all"
        ? { confirm: parsed.confirm === true }
        : parsed.mode === "channel"
          ? { channel: parsed.channel }
          : parsed.mode === "refresh"
            ? { deliveryId: parsed.deliveryId || "" }
            : {};
    return {
      family: "notification_test",
      actionId,
      args,
      outcome: actionId === "hq_notification_test_status" ? "status" : "execute",
    };
  }
  return parseHqOdpExecuteCommand(command);
}

export function preferHqExecuteTools<T extends { function?: { name?: string }; id?: string }>(
  tools: T[],
  command: string,
): T[] {
  const dispatch = dispatchFounderHqExecuteCommand(command);
  const nameOf = (t: T) => t.function?.name || t.id || "";
  if (!dispatch) return tools;
  if (dispatch.outcome === "execute") {
    const sibling = hqExecuteStatusSibling(dispatch.actionId);
    const filtered = sibling ? tools.filter((t) => nameOf(t) !== sibling) : tools;
    return filtered.sort((a, b) => {
      if (nameOf(a) === dispatch.actionId) return -1;
      if (nameOf(b) === dispatch.actionId) return 1;
      const aExec = EXECUTE_IDS.has(nameOf(a));
      const bExec = EXECUTE_IDS.has(nameOf(b));
      if (aExec && !bExec) return -1;
      if (!aExec && bExec) return 1;
      return 0;
    });
  }
  if (dispatch.outcome === "status") {
    return tools.filter((t) => !EXECUTE_IDS.has(nameOf(t)));
  }
  return tools;
}

export function rewriteHqExecuteToolCall(
  command: string,
  actionId: string,
  args: Record<string, unknown>,
): { actionId: string; args: Record<string, unknown> } {
  const dispatch = dispatchFounderHqExecuteCommand(command);
  if (!dispatch || dispatch.outcome !== "execute") return { actionId, args };
  const sibling = hqExecuteStatusSibling(dispatch.actionId);
  if (actionId === sibling || (actionId.endsWith("_status") && EXECUTE_IDS.has(dispatch.actionId))) {
    return { actionId: dispatch.actionId, args: { ...args, ...dispatch.args } };
  }
  return { actionId, args };
}
