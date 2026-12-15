import test from 'node:test';
import assert from 'node:assert/strict';
import { KDF_ITERATIONS, decryptJSON, deriveQuestionsSecret, encryptJSON, newDataKey, passphraseDecrypt, passphraseEncrypt, rawToKey, unwrapRaw, wrapRaw } from '../src/crypto/vaultCrypto.js';
import { generateTotp, isValidTotpSecret } from '../src/crypto/totp.js';
import { daysUntil, fromISO, parseDateInput } from '../src/lib/dates.js';
import { computeNetWorth, diversification, filterVaultByHolder, generateInsights, getBackupHealth } from '../src/lib/analytics.js';
import { applyMerge, diffVaults } from '../src/lib/backup.js';
import { MODULES, assetGroupOf, emptyVault, equityInvestedValue, equityTrackingMode, itemInvestedValue, mutualInvestedValue, resolveHolder } from '../src/data/schema.js';
import { searchVault } from '../src/lib/search.js';
import { buildEmergencyReport, renderEmergencyReportHtml } from '../src/lib/emergencyReport.js';
import { computePortfolioSummary, folderProfileKey, groupHoldingsIntoFolders, sortHoldings } from '../src/lib/folders.js';
import { buildDecoyVault } from '../src/data/decoy.js';
import { matchInstitution, searchInstitutions } from '../src/data/institutions.js';
import { convertAmount, rebaseExchangeRates, safeUrl } from '../src/lib/format.js';
import { moveIdByDelta, moveIdToTarget, reorderByIds, reorderSubsetByIds } from '../src/lib/reorder.js';
import { parseCsv, parseXlsx } from '../src/lib/spreadsheet.js';
import {
  applyImportPlan,
  autoMapColumns,
  buildImportPlan,
  buildTemplateCsv,
  detectHeaderRow,
  getImportableFields,
  parseImportNumber,
} from '../src/lib/portfolioImport.js';

test('KDF uses exactly 600,000 iterations', () => assert.equal(KDF_ITERATIONS, 600000));

test('password wrap/unwrap round-trip, wrong secret rejected, vault encrypt/decrypt', async () => {
  const raw = newDataKey();
  const slot = await wrapRaw(raw, 'Pass123!');
  assert.deepEqual(await unwrapRaw(slot, 'Pass123!'), raw);
  assert.equal(await unwrapRaw(slot, 'wrong'), null);
  const key = await rawToKey(raw);
  const blob = await encryptJSON(key, { hello: 'world' }, 'vault:main');
  assert.deepEqual(await decryptJSON(key, blob, 'vault:main'), { hello: 'world' });
  await assert.rejects(decryptJSON(key, blob, 'vault:decoy')); // AAD binds ciphertext to its profile
});

test('same DEK opens via 8-character password slot and 3 secret recovery questions slot', async () => {
  const raw = newDataKey();
  const pw = await wrapRaw(raw, 'Vault88#'); // strictly <= 8 chars
  const qaSecret = deriveQuestionsSecret([
    { question: 'What was the name of your first elementary school?', answer: 'Lincoln Elementary' },
    { question: 'In what city or town were you born?', answer: 'San Francisco' },
    { question: 'What was your childhood nickname?', answer: 'Ace' },
  ]);
  const rec = await wrapRaw(raw, qaSecret);
  assert.deepEqual(await unwrapRaw(rec, qaSecret), await unwrapRaw(pw, 'Vault88#'));
});

test('encrypted backup file round-trip', async () => {
  const v = buildDecoyVault();
  const file = await passphraseEncrypt(v, 'backup-pass');
  assert.equal(file.kdf.iterations, 600000);
  assert.deepEqual((await passphraseDecrypt(file, 'backup-pass')).items.banking.length, v.items.banking.length);
  await assert.rejects(passphraseDecrypt(file, 'nope'));
});

test('TOTP matches RFC 6238 vector', async () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.ok(isValidTotpSecret(secret));
  assert.equal(await generateTotp(secret, 59_000), '287082');
  assert.equal(await generateTotp(`otpauth://totp/x?secret=${secret}`, 1111111109_000), '081804');
});

test('date parsing: manual overrides', () => {
  assert.equal(parseDateInput('05/12/2027'), '2027-12-05');
  assert.equal(parseDateInput('2027-12-05'), '2027-12-05');
  assert.equal(parseDateInput('5 Dec 2027'), '2027-12-05');
  assert.equal(parseDateInput('31/02/2027'), null);
  assert.equal(parseDateInput('08/28', { monthOnly: true }), '2028-08-31');
  assert.equal(parseDateInput('08/28'), null);
});

test('recurring due dates roll forward monthly', () => {
  const now = new Date(2026, 9, 23); // 23 Oct 2026
  assert.equal(daysUntil('2025-01-25', now, true), 2);
  assert.equal(daysUntil('2025-01-05', now, true), 13); // → 5 Nov
  assert.equal(daysUntil('2026-10-20', now, false), -3);
  assert.ok(fromISO('2026-10-23'));
});

test('net worth, diversification and insights', () => {
  const v = emptyVault();
  v.items.banking = [{ id: 'a', balance: 1000 }];
  v.items.equities = [{ id: 'b', valuation: 3000 }];
  v.items.retirement = [{ id: 'c', balance: 6000 }];
  v.items.insurance = [{ id: 'ins1', policyName: 'Term Plan', cashSurrenderValue: 500, sumAssured: 1000000, premium: 1000, premiumDue: '2026-10-26' }];
  v.items.credit = [{ id: 'd', nickname: 'Card', outstanding: 500, dueDate: '2026-10-25' }];
  v.items.liabilities = [{ id: 'e', title: 'Loan', balance: 2500, apr: 18, emi: 100, paymentDeadline: '2026-01-01' }];
  const nw = computeNetWorth(v);
  assert.equal(nw.assets, 10500);
  assert.equal(nw.debt, 3000);
  assert.equal(nw.net, 7500);
  assert.equal(Math.round(diversification(v).find((d) => d.name === 'Retirement').pct), 57);
  const ins = generateInsights(v, new Date(2026, 9, 23));
  assert.ok(ins.some((i) => i.kind === 'due' && i.id === 'd' && i.days === 2));
  assert.ok(ins.some((i) => i.kind === 'due' && i.id === 'ins1' && i.days === 3));
  assert.ok(ins.some((i) => i.kind === 'apr' && i.id === 'e'));
});

test('smart delta merge highlights conflicts and respects choices', () => {
  const local = emptyVault();
  local.items.banking = [{ id: '1', nickname: 'Mine', balance: 1, updatedAt: 100 }, { id: '3', nickname: 'Same', updatedAt: 1 }];
  const incoming = emptyVault();
  incoming.items.banking = [{ id: '1', nickname: 'Theirs', balance: 2, updatedAt: 200 }, { id: '2', nickname: 'New', updatedAt: 5 }, { id: '3', nickname: 'Same', updatedAt: 9 }];
  const rows = diffVaults(local, incoming);
  const conflict = rows.find((r) => r.status === 'conflict');
  assert.equal(conflict.incomingNewer, true);
  assert.ok(conflict.diffs.some((d) => d.field.key === 'nickname'));
  assert.equal(rows.find((r) => r.key === 'banking:3').status, 'same');
  const merged = applyMerge(local, rows);
  assert.equal(merged.items.banking.find((x) => x.id === '1').nickname, 'Theirs');
  assert.ok(merged.items.banking.some((x) => x.id === '2'));
  conflict.choice = 'local';
  assert.equal(applyMerge(local, rows).items.banking.find((x) => x.id === '1').nickname, 'Mine');
});

test('institution dictionary auto-fills official portals', () => {
  assert.equal(matchInstitution('hdfc bank').url, 'https://www.hdfcbank.com/');
  assert.equal(matchInstitution('SBI').name, 'State Bank of India');
  assert.equal(matchInstitution('EPF').url.includes('epfindia.gov.in'), true);
  assert.ok(searchInstitutions('zer', 'k').some((i) => i.name === 'Zerodha'));
  assert.equal(matchInstitution('unknown bank xyz'), null);
});

test('safeUrl blocks non-http schemes', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('hdfcbank.com'), 'https://hdfcbank.com/');
});

test('every category includes an Additional Notes section field', () => {
  assert.equal(MODULES.length, 10);
  for (const mod of MODULES) {
    const noteField = mod.fields.find((f) => f.key === 'notes');
    assert.ok(noteField, `Missing notes field in module ${mod.id}`);
    assert.equal(noteField.label, 'Additional Notes');
    assert.equal(noteField.type, 'textarea');
    assert.equal(noteField.group, 'notes');
    assert.equal(noteField.required, undefined);
  }
});

test('legacy entries without notes are preserved and merge cleanly with notes updates', () => {
  const local = emptyVault();
  local.items.banking = [{ id: 'b1', nickname: 'Salary', institution: 'HDFC Bank', balance: 50000, updatedAt: 100 }];
  local.items.commodities = [{ id: 'c1', description: 'Gold Coin', estValue: 75000, updatedAt: 100 }];

  const sameLegacy = emptyVault();
  sameLegacy.items.banking = [{ id: 'b1', nickname: 'Salary', institution: 'HDFC Bank', balance: 50000, updatedAt: 100 }];
  sameLegacy.items.commodities = [{ id: 'c1', description: 'Gold Coin', estValue: 75000, updatedAt: 100 }];

  const noDiffRows = diffVaults(local, sameLegacy);
  assert.ok(noDiffRows.every((r) => r.status === 'same'));

  const withNotes = emptyVault();
  withNotes.items.banking = [{ id: 'b1', nickname: 'Salary', institution: 'HDFC Bank', balance: 50000, notes: 'Joint account with spouse', updatedAt: 200 }];
  const rows = diffVaults(local, withNotes);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'conflict');
  assert.ok(rows[0].diffs.some((d) => d.field.key === 'notes' && d.incoming === 'Joint account with spouse'));

  const merged = applyMerge(local, rows);
  assert.equal(merged.items.banking[0].notes, 'Joint account with spouse');
  assert.equal(merged.items.banking[0].balance, 50000);
  assert.equal(merged.items.commodities[0].description, 'Gold Coin');
});

test('banking category supports optional debit card details without breaking existing entries', () => {
  const banking = MODULES.find((m) => m.id === 'banking');
  const keys = ['debitCardNumber', 'debitCardExpiry', 'debitCardCvv', 'atmPin', 'debitCardVariant'];
  for (const k of keys) {
    const field = banking.fields.find((f) => f.key === k);
    assert.ok(field, `Missing ${k} in banking fields`);
    assert.equal(field.group, 'debitCard');
    assert.equal(field.required, undefined);
  }
  assert.ok(banking.badges.includes('debitCardNumber'));
  assert.ok(banking.badges.includes('debitCardCvv'));
  assert.ok(banking.badges.includes('atmPin'));
  assert.ok(banking.assist.includes('debitCardNumber'));

  const legacy = emptyVault();
  legacy.items.banking = [{ id: 'b1', nickname: 'Salary', institution: 'HDFC Bank', atmPin: '1234', balance: 25000, updatedAt: 100 }];
  const updated = emptyVault();
  updated.items.banking = [{
    id: 'b1',
    nickname: 'Salary',
    institution: 'HDFC Bank',
    atmPin: '1234',
    debitCardNumber: '4111111111111111',
    debitCardExpiry: '2029-08-31',
    debitCardCvv: '456',
    debitCardVariant: 'Visa',
    balance: 25000,
    updatedAt: 200,
  }];
  const rows = diffVaults(legacy, updated);
  assert.equal(rows[0].status, 'conflict');
  assert.ok(rows[0].diffs.some((d) => d.field.key === 'debitCardNumber'));
  assert.ok(!rows[0].diffs.some((d) => d.field.key === 'atmPin'));
  const merged = applyMerge(legacy, rows);
  assert.equal(merged.items.banking[0].atmPin, '1234');
  assert.equal(merged.items.banking[0].debitCardNumber, '4111111111111111');
});

test('tile reordering preserves every entry and handles edge cases safely', () => {
  const list = [
    { id: 'a', nickname: 'First', balance: 100 },
    { id: 'b', nickname: 'Second', balance: 200 },
    { id: 'c', nickname: 'Third', balance: 300 },
  ];

  // Dragging 'c' onto 'a' moves 'c' to the front
  const idsAfterDrag = moveIdToTarget(['a', 'b', 'c'], 'c', 'a');
  assert.deepEqual(idsAfterDrag, ['c', 'a', 'b']);

  // Applying orderedIds reorders without mutating or losing entries
  const reordered = reorderByIds(list, idsAfterDrag);
  assert.deepEqual(reordered.map((x) => x.id), ['c', 'a', 'b']);
  assert.equal(reordered[0].balance, 300);

  // Incomplete or duplicate IDs still preserve every existing item defensively
  const safe = reorderByIds(list, ['b', 'b', 'unknown']);
  assert.deepEqual(safe.map((x) => x.id), ['b', 'a', 'c']);

  // Stepwise delta moves clamp at boundaries
  assert.deepEqual(moveIdByDelta(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(moveIdByDelta(['a', 'b', 'c'], 'b', 1), ['a', 'c', 'b']);
  assert.deepEqual(moveIdByDelta(['a', 'b', 'c'], 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(moveIdByDelta(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
});

test('equities support both complete demat portfolio invested value and single stock volume x buying price', () => {
  // Legacy single-stock holding without trackingMode stays in holding mode and preserves quantity & avgCost
  const legacyHolding = { id: 'e1', ticker: 'INFY', institution: 'Zerodha', quantity: 40, avgCost: 1380, valuation: 61200, updatedAt: 100 };
  assert.equal(equityTrackingMode(legacyHolding), 'holding');
  assert.equal(equityInvestedValue(legacyHolding), 55200);

  // Legacy demat portfolio entry with only valuation defaults to portfolio mode without losing valuation
  const legacyPortfolio = { id: 'e2', ticker: 'Zerodha Demat', institution: 'Zerodha', valuation: 420000, updatedAt: 100 };
  assert.equal(equityTrackingMode(legacyPortfolio), 'portfolio');
  assert.equal(equityInvestedValue(legacyPortfolio), null);

  // Portfolio entry with direct Total Invested Value
  const portfolioWithCost = { id: 'e2', ticker: 'Zerodha Demat', institution: 'Zerodha', trackingMode: 'portfolio', investedValue: 350000, valuation: 420000, updatedAt: 200 };
  assert.equal(equityTrackingMode(portfolioWithCost), 'portfolio');
  assert.equal(equityInvestedValue(portfolioWithCost), 350000);

  // Smart delta merge handles investedValue cleanly and ignores virtual computed fields
  const local = emptyVault();
  local.items.equities = [legacyHolding, legacyPortfolio];
  const incoming = emptyVault();
  incoming.items.equities = [legacyHolding, portfolioWithCost];
  const rows = diffVaults(local, incoming);
  assert.equal(rows.find((r) => r.key === 'equities:e1').status, 'same');
  const conflict = rows.find((r) => r.key === 'equities:e2');
  assert.equal(conflict.status, 'conflict');
  assert.ok(conflict.diffs.some((d) => d.field.key === 'investedValue' && d.incoming === 350000));
  assert.ok(!conflict.diffs.some((d) => d.field.key === 'computedInvested'));

  const merged = applyMerge(local, rows);
  assert.equal(merged.items.equities.find((x) => x.id === 'e1').quantity, 40);
  assert.equal(merged.items.equities.find((x) => x.id === 'e2').investedValue, 350000);
  assert.equal(merged.items.equities.find((x) => x.id === 'e2').valuation, 420000);
});

test('assets split cleanly into Fixed and Liquid branches and roll up separately on Dashboard', () => {
  // Legacy entries without assetGroup are inferred cleanly by category
  assert.equal(assetGroupOf({ name: '2BHK Flat', category: 'Real Estate' }), 'fixed');
  assert.equal(assetGroupOf({ name: 'Family Car', category: 'Motor Vehicles' }), 'fixed');
  assert.equal(assetGroupOf({ name: 'HDFC FD', category: 'Fixed Deposits' }), 'liquid');
  assert.equal(assetGroupOf({ name: 'RBI Bond', category: 'Government Bonds' }), 'liquid');
  assert.equal(assetGroupOf({ name: 'Emergency Cash', category: 'Cash in Hand' }), 'liquid');
  assert.equal(assetGroupOf({ name: 'Custom Cash', assetGroup: 'liquid' }), 'liquid');

  const v = emptyVault();
  v.items.banking = [{ id: 'b1', balance: 50000 }];
  v.items.retirement = [{ id: 'r1', balance: 250000 }];
  v.items.commodities = [{ id: 'g1', estValue: 100000 }];
  v.items.assets = [
    { id: 'a1', name: '2BHK Flat', category: 'Real Estate', currentValue: 5000000 },
    { id: 'a2', name: 'HDFC FD', category: 'Fixed Deposits', currentValue: 300000 },
    { id: 'a3', name: 'Emergency Cash', assetGroup: 'liquid', category: 'Cash in Hand', currentValue: 100000 },
    { id: 'a4', name: 'Car', assetGroup: 'fixed', category: 'Motor Vehicles', currentValue: 400000 },
  ];
  const nw = computeNetWorth(v);
  assert.equal(nw.assetSplit.fixed, 5400000);
  assert.equal(nw.assetSplit.fixedCount, 2);
  assert.equal(nw.assetSplit.liquid, 400000);
  assert.equal(nw.assetSplit.liquidCount, 2);
  assert.equal(nw.byClass['Fixed Assets'], 5400000);
  assert.equal(nw.byClass['Liquid Assets'], 400000);
  assert.equal(nw.assetSplit.totalLiquidWealth, 450000);
  assert.equal(nw.assetSplit.totalLongTermMoney, 350000);
  assert.equal(nw.assetSplit.totalFixedAssets, 5400000);
  assert.equal(nw.assetSplit.totalLiquidWealth + nw.assetSplit.totalLongTermMoney + nw.assetSplit.totalFixedAssets, nw.assets);

  const div = diversification(v);
  assert.equal(div.find((d) => d.name === 'Fixed Assets').value, 5400000);
  assert.equal(div.find((d) => d.name === 'Liquid Assets').value, 400000);

  // Reordering within only the liquid branch keeps fixed items in place
  const subsetReordered = reorderSubsetByIds(v.items.assets, ['a3', 'a2']);
  assert.deepEqual(subsetReordered.map((x) => x.id), ['a1', 'a3', 'a2', 'a4']);
});

test('Logins & PINs stays separate from Portfolio analytics and auto-fills common portals', () => {
  const credsMod = MODULES.find((m) => m.id === 'credentials');
  assert.ok(credsMod);
  assert.equal(credsMod.isNonFinancial, true);
  assert.equal(credsMod.headline, undefined);
  assert.equal(matchInstitution('Gmail').url, 'https://mail.google.com/');
  assert.equal(matchInstitution('DigiLocker').url, 'https://www.digilocker.gov.in/');

  const v = emptyVault();
  v.items.banking = [{ id: 'b1', balance: 100000 }];
  const nwBefore = computeNetWorth(v);
  const divBefore = diversification(v);

  v.items.credentials = [
    { id: 'c1', credGroup: 'email', title: 'Personal Gmail', service: 'Gmail (Google)', userId: 'me@gmail.com', password: 'Secret#1', updatedAt: 100 },
    { id: 'c2', credGroup: 'govt', title: 'DigiLocker', service: 'DigiLocker', userId: '9876543210', pin: '123456', updatedAt: 100 },
  ];
  const nwAfter = computeNetWorth(v);
  const divAfter = diversification(v);

  assert.equal(nwAfter.assets, nwBefore.assets);
  assert.equal(nwAfter.debt, nwBefore.debt);
  assert.equal(nwAfter.net, nwBefore.net);
  assert.deepEqual(nwAfter.assetSplit, nwBefore.assetSplit);
  assert.deepEqual(divAfter, divBefore);
  assert.equal(nwAfter.modules.credentials.count, 2);
  assert.equal(nwAfter.modules.credentials.total, 0);

  // Legacy backup without credentials merges cleanly without losing existing entries
  const legacyBackup = { v: 1, items: { banking: [{ id: 'b1', balance: 100000 }] } };
  const rows = diffVaults(v, legacyBackup);
  assert.equal(rows.find((r) => r.key === 'banking:b1').status, 'same');
  const merged = applyMerge(v, rows);
  assert.equal(merged.items.credentials.length, 2);
  assert.equal(merged.items.banking[0].balance, 100000);
});

/** Tiny helper to assemble a real DEFLATE-compressed .xlsx ZIP buffer for testing. */
async function makeTestXlsx(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = enc.encode(name);
    const rawBytes = enc.encode(content);
    const cs = new CompressionStream('deflate-raw');
    const compBuf = await new Response(new Blob([rawBytes]).stream().pipeThrough(cs)).arrayBuffer();
    const compBytes = new Uint8Array(compBuf);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(18, compBytes.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, compBytes);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compBytes.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);
    offset += lh.length + compBytes.length;
  }

  const cdSize = cdParts.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(entries).length, true);
  ev.setUint16(10, Object.keys(entries).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, p);
    p += part.length;
  }
  return out.buffer;
}

test('portfolio upload: parses CSV + XLSX, auto-maps broker columns, and updates non-destructively', async () => {
  assert.equal(parseImportNumber('₹1,25,000.50'), 125000.5);
  assert.equal(parseImportNumber('(450.25)'), -450.25);

  const mfMod = MODULES.find((m) => m.id === 'mutual');
  // Simulate a real Groww/CAMS mutual fund CSV with top banner lines + Total footer row
  const mfCsv = [
    'Mutual Fund Holdings Statement',
    'Generated on 15-Dec-2026',
    'Scheme Name,AMC,Folio No.,Category,Units,Invested Amount,Current Value',
    '"Parag Parikh Flexi Cap – Direct Growth",PPFAS Mutual Fund,1234567/89,Equity - Flexi Cap,250.5,"₹14,629.20","₹19,601.63"',
    '"HDFC Mid-Cap Opportunities",HDFC Mutual Fund,9988776/12,Equity,100,"₹12,000","₹16,500"',
    'Total,,,,,"₹26,629.20","₹36,101.63"',
  ].join('\n');

  const rows = parseCsv(mfCsv);
  const headerIdx = detectHeaderRow(rows, mfMod);
  assert.equal(headerIdx, 2);
  const mapping = autoMapColumns(rows[headerIdx], mfMod);

  const existingMf = [
    {
      id: 'mf-1',
      title: 'Parag Parikh Flexi Cap – Direct Growth',
      institution: 'PPFAS Mutual Fund',
      folio: '1234567/89',
      units: 200,
      nav: 65,
      valuation: 13000,
      nominee: 'Spouse',
      notes: 'Keep for 10+ years',
      createdAt: 100,
    },
  ];
  const plan = buildImportPlan(rows, headerIdx, mapping, mfMod, existingMf);
  assert.equal(plan.find((r) => r.title.includes('Parag Parikh')).status, 'update');
  assert.equal(plan.find((r) => r.title.includes('HDFC Mid-Cap')).status, 'new');
  assert.equal(plan.find((r) => r.title === 'Total').status, 'skip');

  const mergedMf = applyImportPlan(existingMf, plan, 500);
  assert.equal(mergedMf.length, 2);
  const updatedPp = mergedMf.find((x) => x.id === 'mf-1');
  assert.equal(updatedPp.units, 250.5);
  assert.equal(updatedPp.valuation, 19601.63);
  assert.equal(updatedPp.nominee, 'Spouse'); // untouched existing field preserved!
  assert.equal(updatedPp.notes, 'Keep for 10+ years'); // untouched existing notes preserved!

  // Banking upload never exposes secret fields and preserves passwords, PINs & debit cards
  const bankMod = MODULES.find((m) => m.id === 'banking');
  const bankImportableKeys = getImportableFields(bankMod).map((f) => f.key);
  assert.ok(!bankImportableKeys.includes('password'));
  assert.ok(!bankImportableKeys.includes('atmPin'));
  assert.ok(!bankImportableKeys.includes('debitCardCvv'));

  const existingBank = [
    {
      id: 'bk-1',
      nickname: 'Primary Salary',
      institution: 'HDFC Bank',
      accountNumber: '50100234567891',
      balance: 90000,
      userId: 'myuser',
      password: 'SuperSecretPassword!',
      atmPin: '4321',
      debitCardNumber: '4111111111111111',
      notes: 'Branch manager: Raj',
      createdAt: 50,
    },
  ];
  const bankRows = parseCsv(buildTemplateCsv(bankMod));
  const bankHeader = detectHeaderRow(bankRows, bankMod);
  const bankMap = autoMapColumns(bankRows[bankHeader], bankMod);
  const bankPlan = buildImportPlan(bankRows, bankHeader, bankMap, bankMod, existingBank);
  const mergedBank = applyImportPlan(existingBank, bankPlan, 999);
  assert.equal(mergedBank.length, 1);
  assert.equal(mergedBank[0].balance, 145000); // updated
  assert.equal(mergedBank[0].password, 'SuperSecretPassword!'); // preserved!
  assert.equal(mergedBank[0].atmPin, '4321'); // preserved!
  assert.equal(mergedBank[0].debitCardNumber, '4111111111111111'); // preserved!

  // Real .xlsx ZIP/XML parsing end-to-end
  const xlsxBuf = await makeTestXlsx({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Holdings" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Scheme Name</t></si><si><t>Units</t></si><si><t>Current Value</t></si><si><t>Axis Bluechip</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>120.5</v></c><c r="C2"><v>8435</v></c></row></sheetData></worksheet>',
  });
  const sheets = await parseXlsx(xlsxBuf);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, 'Holdings');
  assert.deepEqual(sheets[0].rows, [
    ['Scheme Name', 'Units', 'Current Value'],
    ['Axis Bluechip', '120.5', '8435'],
  ]);
});

test('Family Holder profiles & PAN filter Dashboard/categories cleanly and link CSV imports', () => {
  const holders = [
    { id: 'self', name: 'Aditya', pan: 'ABCDE1234F', hue: 188 },
    { id: 'spouse', name: 'Priya', pan: 'WXYZP9876K', hue: 315 },
    { id: 'joint', name: 'Joint', pan: '', hue: 152 },
  ];

  // Legacy untagged entry defaults to primary holder (inferred: true) without mutating entry
  const legacyItem = { id: 'b1', nickname: 'Salary', balance: 100000 };
  const resolvedLegacy = resolveHolder(legacyItem, holders);
  assert.equal(resolvedLegacy.id, 'self');
  assert.equal(resolvedLegacy.pan, 'ABCDE1234F');
  assert.equal(resolvedLegacy.inferred, true);

  const wifeItem = { id: 'b2', nickname: 'Wife Savings', holderId: 'spouse', balance: 250000 };
  const resolvedWife = resolveHolder(wifeItem, holders);
  assert.equal(resolvedWife.id, 'spouse');
  assert.equal(resolvedWife.name, 'Priya');
  assert.equal(resolvedWife.pan, 'WXYZP9876K');
  assert.equal(resolvedWife.inferred, false);

  const v = emptyVault();
  v.settings.holders = holders;
  v.items.banking = [legacyItem, wifeItem];
  v.items.mutual = [{ id: 'm1', title: 'Wife Index Fund', holderId: 'spouse', valuation: 150000 }];

  // All (Family) vs Self vs Wife net worth
  assert.equal(computeNetWorth(filterVaultByHolder(v, 'all')).assets, 500000);
  assert.equal(computeNetWorth(filterVaultByHolder(v, 'self')).assets, 100000);
  assert.equal(computeNetWorth(filterVaultByHolder(v, 'spouse')).assets, 400000);

  // CSV import with Holder PAN automatically links to Wife's profile
  const mfMod = MODULES.find((m) => m.id === 'mutual');
  const csv = 'Scheme Name,Units,Current Value,PAN\n"SBI Nifty 50",100,25000,wxyzp9876k';
  const rows = parseCsv(csv);
  const map = autoMapColumns(rows[0], mfMod);
  const plan = buildImportPlan(rows, 0, map, mfMod, [], holders);
  assert.equal(plan[0].status, 'new');
  assert.equal(plan[0].patch.holderId, 'spouse');
});

test('Mutual Fund P&L, Backup Health, Global Search, and Redacted Emergency Summary', () => {
  // Mutual fund invested value
  assert.equal(mutualInvestedValue({ units: 250.5, avgCost: 60 }), 15030);
  assert.equal(itemInvestedValue('mutual', { units: 100, avgCost: 50 }), 5000);

  // Backup health states
  const now = Date.UTC(2026, 11, 15);
  const v = emptyVault();
  assert.equal(getBackupHealth(v, now).status, 'empty');
  assert.equal(getBackupHealth(v, now).needsBackup, false);

  v.settings.holders = [
    { id: 'self', name: 'Aditya', pan: 'ABCDE1234F', hue: 188 },
    { id: 'spouse', name: 'Priya', pan: 'WXYZP9876K', hue: 315 },
  ];
  v.items.banking = [
    {
      id: 'bk1',
      nickname: 'Primary Salary',
      institution: 'HDFC Bank',
      accountNumber: '50100234567891',
      userId: 'aditya_net',
      password: 'TopSecretBankPassword99!',
      atmPin: '7391',
      debitCardNumber: '4111222233334444',
      debitCardCvv: '777',
      balance: 200000,
      support: '1800-1600',
      notes: 'Safe key in locker <script>alert(1)</script>',
    },
  ];
  v.items.insurance = [
    {
      id: 'ins1',
      holderId: 'spouse',
      policyName: 'Term Life 1Cr',
      provider: 'HDFC Life',
      policyNumber: 'POL-88776655',
      sumAssured: 10000000,
      nominee: 'Aditya',
      support: '1800-266-9777',
    },
  ];
  v.items.credentials = [
    {
      id: 'cr1',
      credGroup: 'govt',
      title: 'DigiLocker',
      service: 'DigiLocker',
      userId: '9876543210',
      password: 'UltraSecretDigiPassword!',
      pin: '808182',
    },
  ];

  // Never backed up -> needsBackup true
  assert.equal(getBackupHealth(v, now).status, 'never');
  assert.equal(getBackupHealth(v, now).needsBackup, true);

  // Recent backup -> ok
  v.settings.lastBackupAt = now - 2 * 86_400_000;
  v.updatedAt = now - 1 * 86_400_000;
  assert.equal(getBackupHealth(v, now).status, 'ok');
  assert.equal(getBackupHealth(v, now).needsBackup, false);

  // Stale backup (>14 days) with newer edits -> stale
  v.settings.lastBackupAt = now - 20 * 86_400_000;
  v.updatedAt = now - 1 * 86_400_000;
  assert.equal(getBackupHealth(v, now).status, 'stale');
  assert.equal(getBackupHealth(v, now).needsBackup, true);

  // Global search finds across categories and never leaks raw passwords/PINs
  assert.ok(searchVault(v, 'DigiLocker').some((r) => r.module.id === 'credentials'));
  assert.ok(searchVault(v, 'Priya').some((r) => r.module.id === 'insurance'));
  assert.ok(searchVault(v, 'POL-88776655').some((r) => r.module.id === 'insurance'));
  assert.equal(searchVault(v, 'TopSecretBankPassword99!').length, 0);
  assert.equal(searchVault(v, 'UltraSecretDigiPassword!').length, 0);
  assert.equal(searchVault(v, '7391').length, 0);
  assert.equal(searchVault(v, '808182').length, 0);

  // Redacted Emergency Summary strips all secrets & Logins, masks account number, escapes HTML
  const report = buildEmergencyReport(v, { holderId: 'all', includeAmounts: true, maskAccountIds: true, generatedAt: now });
  const html = renderEmergencyReportHtml(report);
  assert.ok(html.includes('Primary Salary'));
  assert.ok(html.includes('••••7891'));
  assert.ok(html.includes('POL-88776655'));
  assert.ok(html.includes('1800-266-9777'));
  assert.ok(!html.includes('50100234567891'));
  assert.ok(!html.includes('TopSecretBankPassword99!'));
  assert.ok(!html.includes('UltraSecretDigiPassword!'));
  assert.ok(!html.includes('4111222233334444'));
  assert.ok(!html.includes('808182'));
  assert.ok(!html.includes('DigiLocker'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
});

test('Equities & Mutual Funds group into folders with per-folder and overall Net P&L, sorting, and folder import', () => {
  const holders = [
    { id: 'self', name: 'Aditya', pan: 'ABCDE1234F', hue: 188 },
    { id: 'spouse', name: 'Priya', pan: 'WXYZP9876K', hue: 315 },
  ];

  const stocks = [
    { id: 's1', ticker: 'RELIANCE', institution: 'Zerodha', quantity: 10, avgCost: 2000, valuation: 26000 }, // +6000 (+30%)
    { id: 's2', ticker: 'TCS', institution: 'Zerodha', quantity: 5, avgCost: 4000, valuation: 18000 }, // -2000 (-10%)
    { id: 's3', ticker: 'INFY', institution: 'Zerodha', holderId: 'spouse', portfolioGroup: 'Wife Long Term', quantity: 20, avgCost: 1500, valuation: 36000 }, // +6000 (+20%)
  ];

  const eqFolders = groupHoldingsIntoFolders('equities', stocks, holders);
  assert.equal(eqFolders.length, 2);
  const selfZerodha = eqFolders.find((f) => f.label === 'Zerodha');
  assert.equal(selfZerodha.count, 2);
  assert.equal(selfZerodha.totalInvested, 40000);
  assert.equal(selfZerodha.totalValue, 44000);
  assert.equal(selfZerodha.pnl, 4000);
  assert.equal(Math.round(selfZerodha.pnlPct), 10);

  const wifeFolder = eqFolders.find((f) => f.label === 'Wife Long Term');
  assert.equal(wifeFolder.holder.id, 'spouse');
  assert.equal(wifeFolder.pnl, 6000);

  const overall = computePortfolioSummary('equities', stocks);
  assert.equal(overall.totalInvested, 70000);
  assert.equal(overall.totalValue, 80000);
  assert.equal(overall.pnl, 10000);

  // Sorting: top gainer vs top loser vs highest value
  assert.equal(sortHoldings('equities', stocks, 'gain')[0].ticker, 'RELIANCE');
  assert.equal(sortHoldings('equities', stocks, 'loss')[0].ticker, 'TCS');
  assert.equal(sortHoldings('equities', stocks, 'value')[0].ticker, 'INFY');

  // Mutual funds folder grouping
  const mfs = [
    { id: 'm1', title: 'PPFAS Flexi Cap', institution: 'PPFAS Mutual Fund', portfolioGroup: 'Coin SIPs', units: 100, avgCost: 50, nav: 75, valuation: 7500 },
    { id: 'm2', title: 'HDFC Mid Cap', institution: 'HDFC Mutual Fund', portfolioGroup: 'Coin SIPs', units: 50, avgCost: 100, nav: 120, valuation: 6000 },
  ];
  const mfFolders = groupHoldingsIntoFolders('mutual', mfs, holders);
  assert.equal(mfFolders.length, 1);
  assert.equal(mfFolders[0].label, 'Coin SIPs');
  assert.equal(mfFolders[0].totalInvested, 10000);
  assert.equal(mfFolders[0].totalValue, 13500);
  assert.equal(mfFolders[0].pnl, 3500);

  // Folder-scoped CSV import tags new stocks into the active folder automatically
  const eqMod = MODULES.find((m) => m.id === 'equities');
  const csv = 'Symbol,Qty,Avg Price,LTP\nHDFCBANK,10,1500,1700';
  const rows = parseCsv(csv);
  const map = autoMapColumns(rows[0], eqMod);
  const plan = buildImportPlan(rows, 0, map, eqMod, stocks, holders, {
    portfolioGroup: 'Wife Long Term',
    institution: 'Zerodha',
    holderId: 'spouse',
  });
  assert.equal(plan[0].status, 'new');
  assert.equal(plan[0].patch.portfolioGroup, 'Wife Long Term');
  assert.equal(plan[0].patch.institution, 'Zerodha');
  assert.equal(plan[0].patch.holderId, 'spouse');
  assert.equal(plan[0].patch.valuation, 17000);
});

test('Multi-currency conversion rates, folder-level logins, and per-fund Mutual Fund logins', () => {
  const rates = { INR: 1, USD: 85, EUR: 92, GBP: 108 };
  assert.equal(convertAmount(1000, 'USD', 'INR', rates), 85000);
  assert.equal(convertAmount(50000, undefined, 'INR', rates), 50000); // legacy entry without currency stays in base

  // Switching base currency INR -> USD rebases cleanly
  const rebased = rebaseExchangeRates('INR', 'USD', rates);
  assert.equal(rebased.USD, 1);
  assert.equal(Math.round(rebased.INR * 10000) / 10000, 0.0118);

  // Mixed-currency Net Worth & Folder summary convert accurately into Base Currency (INR)
  const v = emptyVault();
  v.settings.currency = 'INR';
  v.settings.exchangeRates = rates;
  v.items.banking = [
    { id: 'b1', nickname: 'India Savings', balance: 100000 },
    { id: 'b2', nickname: 'US Checking', currency: 'USD', balance: 1000 }, // ₹85,000
  ];
  v.items.equities = [
    { id: 'e1', ticker: 'AAPL', institution: 'Charles Schwab', currency: 'USD', quantity: 10, avgCost: 150, valuation: 2000 }, // Inv ₹1,27,500, Val ₹1,70,000
  ];
  const nw = computeNetWorth(v);
  assert.equal(nw.modules.banking.total, 185000);
  assert.equal(nw.modules.equities.total, 170000);
  assert.equal(nw.assets, 355000);

  // Folder-level login profile attaches cleanly to matching folder without mutating items
  const eqSummary = computePortfolioSummary('equities', v.items.equities, 'INR', rates);
  assert.equal(eqSummary.totalInvested, 127500);
  assert.equal(eqSummary.totalValue, 170000);
  assert.equal(eqSummary.pnl, 42500);

  const pKey = folderProfileKey('equities', 'self::charles schwab');
  const profiles = { [pKey]: { userId: 'schwab_user', password: 'BrokerPassword!', portalUrl: 'https://www.schwab.com/' } };
  const folders = groupHoldingsIntoFolders('equities', v.items.equities, v.settings.holders, 'INR', rates, profiles);
  assert.equal(folders[0].profile.userId, 'schwab_user');
  assert.equal(folders[0].totalValue, 170000);

  // Mutual Funds supports per-fund login credentials as well
  const mfMod = MODULES.find((m) => m.id === 'mutual');
  assert.ok(mfMod.fields.some((f) => f.key === 'userId' && f.type === 'userid'));
  assert.ok(mfMod.fields.some((f) => f.key === 'password' && f.type === 'secret'));
  assert.ok(mfMod.fields.some((f) => f.key === 'totpSecret' && f.type === 'totp'));
  assert.ok(mfMod.badges.includes('userId'));
  assert.ok(mfMod.badges.includes('password'));

  // CSV import maps Currency column
  const eqMod = MODULES.find((m) => m.id === 'equities');
  const csv = 'Symbol,Broker,Qty,Avg Price,Current Value,Currency\nMSFT,Charles Schwab,5,300,2000,usd';
  const rows = parseCsv(csv);
  const map = autoMapColumns(rows[0], eqMod);
  const plan = buildImportPlan(rows, 0, map, eqMod, []);
  assert.equal(plan[0].patch.currency, 'USD');
});
