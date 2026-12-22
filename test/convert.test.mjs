import assert from 'node:assert/strict';
import { convertCsvInputs, formatOutput, normalizeDate, parseAmountCents } from '../bin/convert.mjs';

assert.equal(parseAmountCents('($1,234.56)'), -123456);
assert.equal(parseAmountCents('1.234,56'), 123456);
assert.equal(normalizeDate('03/04/2026', 'mdy'), '2026-03-04');
assert.equal(normalizeDate('03/04/2026', 'dmy'), '2026-04-03');

const res = convertCsvInputs([
  {
    name: 'nov.csv',
    text: '\uFEFFPosting Date,Description,Debit,Credit,Balance\n'
      + '11/02/2026,"Client, LLC Retainer",,4200.00,5000.00\n'
      + '11/03/2026,"=SUM(1+1) AWS Cloud",100.00,,4900.00\n'
      + '11/05/2026,"Coffee Shop",5.50,,4894.50\n',
  },
  {
    name: 'dec.csv',
    text: 'Date;Details;Amount\n11/05/2026;"Coffee Shop";-5.50\n12/01/2026;"Domain Renewal";-11.17\n',
  },
], { dateOrder: 'mdy', dedup: true });

assert.equal(res.totalRaw, 5);
assert.equal(res.dupCount, 1);
assert.equal(res.transactions.length, 4);

const qbo3 = formatOutput(res.transactions, 'qbo3');
assert.ok(qbo3.includes("'=SUM(1+1) AWS Cloud"), 'Formula injection must be neutralized');
assert.ok(qbo3.includes('11/02/2026,"Client, LLC Retainer",4200.00'));

const qbo4 = formatOutput(res.transactions, 'qbo4');
assert.ok(qbo4.startsWith('\uFEFFDate,Description,Credit,Debit'));

const xero = formatOutput(res.transactions, 'xero');
assert.ok(xero.startsWith('\uFEFF*Date,*Amount,Payee,Description,Reference'));

const ofx = formatOutput(res.transactions, 'qbo', 'USD');
assert.ok(ofx.includes('OFXHEADER:100') && (ofx.match(/<STMTTRN>/g) || []).length === 4);

const flip = convertCsvInputs([
  { name: 'cc.csv', text: 'Date,Description,Amount\n11/10/2026,Hotel,250.00\n' },
], { flipSign: true });
assert.equal(flip.transactions[0].amountCents, -25000);
assert.equal(flip.transactions[0].debitCents, 25000);

console.log('ALL bank-csv-to-qbo TESTS PASSED');
