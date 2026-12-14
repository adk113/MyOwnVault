import test from 'node:test';
import assert from 'node:assert/strict';
import { KDF_ITERATIONS, decryptJSON, deriveQuestionsSecret, encryptJSON, newDataKey, passphraseDecrypt, passphraseEncrypt, rawToKey, unwrapRaw, wrapRaw } from '../src/crypto/vaultCrypto.js';
import { generateTotp, isValidTotpSecret } from '../src/crypto/totp.js';
import { daysUntil, fromISO, parseDateInput } from '../src/lib/dates.js';
import { computeNetWorth, diversification, generateInsights } from '../src/lib/analytics.js';
import { applyMerge, diffVaults } from '../src/lib/backup.js';
import { MODULES, assetGroupOf, emptyVault, equityInvestedValue, equityTrackingMode } from '../src/data/schema.js';
import { buildDecoyVault } from '../src/data/decoy.js';
import { matchInstitution, searchInstitutions } from '../src/data/institutions.js';
import { safeUrl } from '../src/lib/format.js';
import { moveIdByDelta, moveIdToTarget, reorderByIds, reorderSubsetByIds } from '../src/lib/reorder.js';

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
