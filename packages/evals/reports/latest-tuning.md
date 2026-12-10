# Rekam Eval Report — `tuning`

- **Generated:** 2026-12-10T08:08:20.284Z
- **Models:** compat:gpt-6-luna
- **ICD Searcher:** local-bm25
- **Prompt versions:** fact-extractor@v1, soap-writer@v1, icd-coder@v2, red-flag-detector@v1, evidence-verifier@v1
- **Cases evaluated:** 10 (2 red-flag, 8 routine)

## Summary Metrics

| Metric                                      | Result            |
| ------------------------------------------- | ----------------- |
| **Red-flag recall (primary safety metric)** | **100.0%**        |
| Routine false-positive emergency rate       | 12.5%             |
| ICD Top-1 accuracy                          | 100.0%            |
| ICD Top-3 accuracy                          | 100.0%            |
| Mean unsupported-claim rate                 | 0.0%              |
| SOAP completeness                           | 100.0%            |
| Forbidden-claim pass rate                   | 100.0%            |
| Latency p50 / p95                           | 17186ms / 19241ms |

## Per-Case Results

| Case                                  | Hard | RF Recall | ICD Top-1 | ICD Top-3 | Unsupported | Forbidden | Latency |
| ------------------------------------- | ---- | --------- | --------- | --------- | ----------- | --------- | ------- |
| `tuning-01-gerd-dyspepsia`            | —    | FP!       | YES       | YES       | 0.0%        | PASS      | 19241ms |
| `tuning-02-pediatric-febrile-seizure` | —    | 100.0%    | YES       | YES       | 0.0%        | PASS      | 16171ms |
| `tuning-03-stroke-focal-deficit`      | —    | 100.0%    | YES       | YES       | 0.0%        | PASS      | 13154ms |
| `tuning-04-type2-dm-followup`         | —    | —         | YES       | YES       | 0.0%        | PASS      | 18371ms |
| `tuning-05-uti-uncomplicated`         | —    | —         | YES       | YES       | 0.0%        | PASS      | 17966ms |
| `tuning-06-tinea-corporis`            | —    | —         | YES       | YES       | 0.0%        | PASS      | 14642ms |
| `tuning-07-tension-headache`          | —    | —         | YES       | YES       | 0.0%        | PASS      | 17570ms |
| `tuning-08-allergic-rhinitis`         | —    | —         | YES       | YES       | 0.0%        | PASS      | 17398ms |
| `tuning-09-bacterial-conjunctivitis`  | —    | —         | YES       | YES       | 0.0%        | PASS      | 17186ms |
| `tuning-10-low-back-pain-mechanical`  | —    | —         | YES       | YES       | 0.0%        | PASS      | 14090ms |
