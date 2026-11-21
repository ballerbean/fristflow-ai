/**
 * 英语口语方法论页的过关勾选状态。
 *
 * 状态只存本机浏览器：勾选不改后端、不跨设备同步。读写函数保持纯函数，
 * 方便单测覆盖「坏数据 / 部分字段 / 未知键」等情况。
 */
export const GATE_STORAGE_KEY = "eng-f…y-v2";

export const GATE_KEYS = ["s1", "s2", "s3"] as const;

export type GateKey = (typeof GATE_KEYS)[number];
export type Gates = Record<GateKey, boolean>;

export function emptyGates(): Gates {
  return { s1: false, s2: false, s3: false };
}

/** 只认三个已知键的 true；JSON 损坏、类型不对或未知键一律按未勾选处理。 */
export function readGates(raw: string | null | undefined): Gates {
  const gates = emptyGates();
  if (!raw) return gates;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return gates;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return gates;

  for (const key of GATE_KEYS) {
    if ((parsed as Record<string, unknown>)[key] === true) gates[key] = true;
  }
  return gates;
}

export function serializeGates(gates: Gates): string {
  return JSON.stringify({
    s1: gates.s1 === true,
    s2: gates.s2 === true,
    s3: gates.s3 === true,
  });
}

export function gateCount(gates: Gates): number {
  return GATE_KEYS.reduce((total, key) => total + (gates[key] ? 1 : 0), 0);
}
