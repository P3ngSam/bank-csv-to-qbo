# bank-csv-to-qbo

零依赖本地命令行工具：清洗银行导出的混乱 CSV、合并重叠月份、自动识别并去重、修正 `DD/MM` 与 `MM/DD` 日期、一键反转信用卡正负号、中和 Excel 公式注入（`=`/`+`/`-`/`@`），直接输出 **QuickBooks Online（3 列 / 4 列 CSV）**、**Xero CSV** 与 **OFX 1.02 / `.qbo`**。

**全程本地离线执行，0 字节上传。**

## 用法

```bash
node bin/convert.mjs --format qbo --currency USD --out merged.qbo nov.csv dec.csv
node bin/convert.mjs --format xero --date dmy --out xero.csv barclays.csv
node bin/convert.mjs --format qbo3 --flip-sign --out qbo.csv card.csv
```

运行自测：`npm test`

需要网页可视化版（支持手工保留合法同日重复交易、导出带活公式 Excel）：[LocalStatement CSV Cleaner & QBO Converter](https://localstatement.p3ngsam.com/csv-to-qbo/)。

## License

MIT
