/**
 * 接口集成专题（脱敏通用版）：只讲方法与通用模式，
 * 示例全部虚构，不含任何真实项目、客户、单号、地址与凭据。
 */
export interface IntegrationPattern {
  id: string; name: string; direction: string; when: string;
  trigger: string; idempotency: string; failure: string;
}
export const INTEGRATION_PATTERNS: readonly IntegrationPattern[] = [
  { id: "push-in", name: "外围系统推 SAP 建单", direction: "外围 → SAP", when: "电商/门户订单、供应商送货通知等外部单据进 SAP 落单。", trigger: "外围事件驱动推送，或 SAP 侧定时拉取待处理清单。", idempotency: "以外部单号为业务键建唯一索引；重复推送返回已建单号，不重复建单。", failure: "校验失败进异常池人工处理；超时先查单再决定是否重推，禁止盲目自动重试。" },
  { id: "push-out", name: "SAP 推外围同步主数据/单据", direction: "SAP → 外围", when: "采购订单审批后同步给供应商平台、物料主数据分发。", trigger: "审批完成等状态事件后由定时扫描发送，避免保存事务内同步外呼。", idempotency: "发送成功才回写已发送标记与发送快照时间；变更靠变更记录时间比对识别。", failure: "对方返回业务失败码不回写标记，下轮扫描自动重发；连续失败告警。" },
  { id: "query", name: "查询类接口", direction: "双向查询", when: "库存、订单状态、ASN 到货查询等只读场景。", trigger: "调用方实时查询，SAP 侧只读不落单。", idempotency: "天然幂等；注意分页与时间窗，避免全表扫描。", failure: "超时返回明确错误码与可重试标识，调用方退避重试。" },
  { id: "callback", name: "异步回调 / 状态回传", direction: "SAP → 外围（回传）", when: "收货、质检、开票结果回传给外部平台对账。", trigger: "业务过账后产生待回传记录，批量发送。", idempotency: "以凭证号+行号为键，对方按业务键去重；回传状态机单向推进。", failure: "对方未确认前保留待回传状态；日终对账清单兜底差异。" },
] as const;

/** FS 五段式结构（与工具箱 FS 生成器同源口径）。 */
export const FS_SECTIONS: readonly { title: string; write: string; avoid: string }[] = [
  { title: "一、接口概述", write: "业务背景、方向、触发方式、频率与数据量级，一句话说清谁调谁。", avoid: "不写实现细节与真实系统地址、账号。" },
  { title: "二、字段映射", write: "源字段、目标字段、类型、必填、取值规则与代码映射（单位/税码/币种是否同码）。", avoid: "未确认字段不传；不靠主数据反查猜原值，能存原值就存原值。" },
  { title: "三、业务规则", write: "校验顺序、状态前置条件、数量/价格控制、取消与变更走哪条通道。", avoid: "不把配置猜测写成结论，未定项进待确认清单。" },
  { title: "四、异常与重试", write: "错误码分类、幂等键、重试策略、异常池与人工处理入口、对账方式。", avoid: "响应不带业务键时禁止自动重试，防重复建单。" },
  { title: "五、待确认清单", write: "每项写清问谁、影响什么、默认假设是什么，短到能带进会议逐项过。", avoid: "不堆十几条假待确认；已定的不要再列。" },
] as const;

export const INTEGRATION_CHECKLIST: readonly string[] = [
  "幂等键是什么？重复推送会不会重复建单？",
  "触发时机是状态事件还是定时扫描？保存事务里有没有同步外呼？",
  "变更与取消走原接口还是独立通道？对方如何识别版本？",
  "代码类字段（供应商/物料/税码/币种/单位）两边同码还是要映射表？",
  "日期字段精度到天还是到秒？时区口径谁定？",
  "失败谁看、多久告警、日终如何对账兜底？",
  "测试数据是否全虚构？联调环境与生产地址是否隔离记录？",
] as const;
