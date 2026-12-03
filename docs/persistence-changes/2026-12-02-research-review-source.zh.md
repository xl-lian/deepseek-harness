---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-02-research-review-source

[English](2026-12-02-research-review-source.md) | 中文

## 概述

新增 research-review 和 research-review-question 消息来源类型，用于 research profile 中审阅卡片的决定和提问。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-02-research-review-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-22-action-card-status"
    after: "b8d1f1c184d61881c9fba6c505214739f770a628a635cf32c913885fa40aaeba"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-22-action-card-status"
    after: "ec01282465cab83c87526a191d3fee10c936868ff00eba8d83fc6a96ddc97ab4"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-22-action-card-status"
    after: "f2dcb4513dba7318e2ca5686ecb68b483a831ffe864d3a9a8f47787b1178519b"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-22-action-card-status"
    after: "a4cdc6fddcf08e66a49b4a9d348001bf3cc343f43eb5c8969dafa9692db1eaeb"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

这两个类型只用于归属：未加载 research-loop UI 插件的读取方按未知类型处理，保留记录的文本和通知摘要，模型在任何读取方看到的用户文本相同。没有修改已有类型或字段。

<a id="verification"></a>
## 验证

client-ui-research-loop 的 tests/review.host.spec.ts 记录一个决定并发送一个提问，检查每条排队消息的来源和文本，并把已记录的 research-review 和 research-review-question 消息折叠为审阅状态。

<a id="dev-note"></a>
## 开发备注

无。
