# Feed virtualization full-matrix summary

Generated: 2026-10-02T12:03:55.178Z
Status: complete

## Inputs

- Current complete: yes
- Current terminal complete file: none
- Baseline complete: yes
- Baseline terminal complete file: none

### Sources by size

| Variant | Size | Component | Source file | Phase | Step | Metric version |
| --- | --- | --- | --- | --- | --- | ---: |
| current | 100 | cold | reports/report-1790942355015.json | complete |  | 2 |
| current | 100 | warm | reports/report-1790942355015.json | complete |  | 2 |
| current | 1000 | cold | reports/report-1790942300345.json | complete |  | 2 |
| current | 1000 | warm | reports/report-1790942300345.json | complete |  | 2 |
| current | 5000 | cold | reports/report-1790942400599.json | cold-complete |  | 2 |
| current | 5000 | warm | 4 warm batch reports | warm-complete |  | 2 |
| baseline | 100 | cold | reports/report-1790940739691.json | complete |  | 2 |
| baseline | 100 | warm | reports/report-1790940739691.json | complete |  | 2 |
| baseline | 1000 | cold | reports/report-1790940937395.json | complete |  | 2 |
| baseline | 1000 | warm | reports/report-1790940937395.json | complete |  | 2 |
| baseline | 5000 | cold | reports/report-1790938287383.json | checkpoint | cold-complete | 2 |
| baseline | 5000 | warm | 4 warm batch reports | warm-complete |  | 2 |

## Metadata

- Comparable environment metadata: yes
- Current userAgent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:156.0) Gecko/20100101 Firefox/156.0
- Baseline userAgent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:156.0) Gecko/20100101 Firefox/156.0

## Criteria

- 1000/5000 warm median: current must be at least 50% faster than baseline.
- 100-item warm median: current may regress by at most max(5ms, 10% of baseline).
- P95 is reported for visibility but is not a pass gate.
- Mounted DOM limit: current max total cards <= 80.

## Comparison

| Size | Metric | Current median | Baseline median | Median improvement | Current p95 | Baseline p95 | P95 improvement |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | cold.feedEnter | 125 | 204 | 38.73% | 253 | 230 | -10% |
| 100 | cold.findsEnter | 132 | 209 | 36.84% | 188 | 252 | 25.4% |
| 100 | warm.feed | 23 | 111 | 79.28% | 29 | 134 | 78.36% |
| 100 | warm.finds | 23 | 119 | 80.67% | 41 | 146 | 71.92% |
| 1000 | cold.feedEnter | 126 | 1007 | 87.49% | 195 | 1175 | 83.4% |
| 1000 | cold.findsEnter | 125 | 1153 | 89.16% | 242 | 1498 | 83.85% |
| 1000 | warm.feed | 28 | 1062 | 97.36% | 49 | 2344 | 97.91% |
| 1000 | warm.finds | 28 | 1200 | 97.67% | 51 | 1911 | 97.33% |
| 5000 | cold.feedEnter | 181 | 6761 | 97.32% | 215 | 9483 | 97.73% |
| 5000 | cold.findsEnter | 167 | 6176 | 97.3% | 194 | 9180 | 97.89% |
| 5000 | warm.feed | 37 | 6299 | 99.41% | 74 | 9028 | 99.18% |
| 5000 | warm.finds | 30 | 6588 | 99.54% | 35 | 10969 | 99.68% |

## Warm protocol

| Size | Current protocol | Baseline protocol |
| --- | --- | --- |
| 100 | single 20 or pending | single 20 or pending |
| 1000 | single 20 or pending | single 20 or pending |
| 5000 | 4x5=20 | 4x5=20 |

## Mounted DOM

| Size | Current max cards | Baseline max cards | Current <= 80 |
| --- | ---: | ---: | --- |
| 100 | 17 | 100 | yes |
| 1000 | 17 | 1000 | yes |
| 5000 | 17 | 5000 | yes |

P95 columns are report-only and are not used for pass/fail.

## Checks

- PASS: 100 warm.feed warm median regression <= max(5ms, 10% baseline)
- PASS: 100 warm.finds warm median regression <= max(5ms, 10% baseline)
- PASS: 100 max mounted <= 80
- PASS: 1000 warm.feed warm median reduction >= 50%
- PASS: 1000 warm.finds warm median reduction >= 50%
- PASS: 1000 max mounted <= 80
- PASS: 5000 warm.feed warm median reduction >= 50%
- PASS: 5000 warm.finds warm median reduction >= 50%
- PASS: 5000 max mounted <= 80
