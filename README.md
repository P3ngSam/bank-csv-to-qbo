# bank-csv-to-qbo

Zero-dependency local CLI that cleans messy bank CSV exports, merges overlapping months, deduplicates repeat rows, fixes `DD/MM` vs `MM/DD` dates, flips credit-card signs, neutralizes Excel formula injections (`=`, `+`, `-`, `@`), and exports **QuickBooks Online (3-col / 4-col CSV)**, **Xero CSV**, or **OFX 1.02 / `.qbo`**.

**Zero uploads. Runs 100% offline in Node 18+.**

> [中文说明](./README.zh-CN.md)

## Quick Start

```bash
# Merge two overlapping monthly CSVs -> QuickBooks/Xero .qbo OFX
node bin/convert.mjs --format qbo --currency USD --out merged.qbo nov.csv dec.csv

# UK/EU/AU DD/MM/YYYY dates + Xero CSV
node bin/convert.mjs --format xero --date dmy --out xero.csv barclays.csv

# Credit card CSV (purchases exported as positive) -> QuickBooks 3-col CSV
node bin/convert.mjs --format qbo3 --flip-sign --out qbo.csv card.csv
```

Flags: `--format qbo|qbo3|qbo4|xero` · `--date mdy|dmy` · `--currency USD|GBP|EUR|CAD|AUD` · `--flip-sign` · `--keep-dups` · `--out <file>`

## Run Tests

```bash
npm test
```

## Prefer a Visual Browser UI (No Terminal)?

Drop files visually, toggle individual duplicate rows back on (e.g., two legitimate `$5` coffees the same day), and export `.xlsx` with live `SUM()` formulas inside your browser (0 bytes uploaded): [LocalStatement CSV Cleaner & QBO Converter](https://localstatement.p3ngsam.com/csv-to-qbo/).

## License

MIT — Copyright (c) 2026 P3ngSam
