---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-02-research-review-source

English | [中文](2026-12-02-research-review-source.zh.md)

## Summary

Adds the research-review and research-review-question message source kinds for review card decisions and questions in the research profile.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Both kinds are attribution only: readers without the research-loop UI plugin fall through unknown kinds and keep the recorded text and notice summary, and the model sees the same user text in every reader. No existing kind or field changes.

<a id="verification"></a>
## Verification

tests/review.host.spec.ts in client-ui-research-loop records a decision and sends a question, checks each queued message's source and text, and folds logged research-review and research-review-question messages into the review state.

<a id="dev-note"></a>
## Dev Note

None.
