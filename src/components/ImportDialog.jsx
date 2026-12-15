import { useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, Download, FileSpreadsheet, RefreshCw, ShieldCheck, SlidersHorizontal, Upload } from 'lucide-react';
import { Modal } from './ui.jsx';
import Sensitive from './Sensitive.jsx';
import { formatMoney } from '../lib/format.js';
import { parseSpreadsheetFile } from '../lib/spreadsheet.js';
import {
  applyImportPlan,
  autoMapColumns,
  buildImportPlan,
  buildTemplateCsv,
  detectHeaderRow,
  getImportableFields,
} from '../lib/portfolioImport.js';

function downloadCsv(filename, csvText) {
  const url = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fmtVal(field, value, currency) {
  if (value === undefined || value === '' || value === null) return <i className="muted">empty</i>;
  if (field?.type === 'money' || field?.type === 'computed') {
    const n = Number(value);
    return <Sensitive>{formatMoney(n, currency, { decimals: n % 1 ? 2 : 0 })}</Sensitive>;
  }
  if (field?.sensitive) return <Sensitive>{String(value)}</Sensitive>;
  return <>{String(value)}</>;
}

const EMPTY_ROWS = [];

export default function ImportDialog({ open, module, existingItems, currency, holders, defaultPatch, contextLabel, onClose, onApply }) {
  const fileRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState({});
  const [showMapper, setShowMapper] = useState(false);
  const [overrides, setOverrides] = useState({}); // rowIndex -> boolean
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const importFields = useMemo(() => getImportableFields(module), [module]);
  const activeSheet = sheets[sheetIdx] || null;
  const rows = activeSheet?.rows ?? EMPTY_ROWS;
  const headers = rows[headerRow] ?? EMPTY_ROWS;

  const loadSheet = (sheetList, idx) => {
    const s = sheetList[idx];
    const r = s?.rows || [];
    const hIdx = detectHeaderRow(r, module);
    const auto = autoMapColumns(r[hIdx] || [], module);
    setSheetIdx(idx);
    setHeaderRow(hIdx);
    setMapping(auto);
    setOverrides({});
    setShowMapper(Object.keys(auto).length < 2);
  };

  const resetFile = () => {
    setFileName('');
    setSheets([]);
    setSheetIdx(0);
    setHeaderRow(0);
    setMapping({});
    setOverrides({});
    setError('');
  };

  const onPickFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const parsed = await parseSpreadsheetFile(file);
      const nonEmpty = parsed.filter((s) => s.rows && s.rows.length > 0);
      if (nonEmpty.length === 0) throw new Error('This file appears to be empty.');
      setFileName(file.name);
      setSheets(nonEmpty);
      loadSheet(nonEmpty, 0);
    } catch (err) {
      setError(err?.message || 'Could not read this file. Please upload a valid .xlsx or .csv file.');
      setSheets([]);
    } finally {
      setBusy(false);
    }
  };

  const basePlan = useMemo(() => {
    if (!activeSheet) return [];
    return buildImportPlan(rows, headerRow, mapping, module, existingItems, holders, defaultPatch);
  }, [activeSheet, rows, headerRow, mapping, module, existingItems, holders, defaultPatch]);

  const plan = useMemo(
    () => basePlan.map((r) => (overrides[r.rowIndex] !== undefined ? { ...r, selected: overrides[r.rowIndex] } : r)),
    [basePlan, overrides],
  );

  const counts = useMemo(() => {
    let nNew = 0;
    let nUpd = 0;
    let nSame = 0;
    let nSkip = 0;
    let nSel = 0;
    for (const r of plan) {
      if (r.status === 'new') nNew++;
      else if (r.status === 'update') nUpd++;
      else if (r.status === 'same') nSame++;
      else nSkip++;
      if (r.selected) nSel++;
    }
    return { nNew, nUpd, nSame, nSkip, nSel };
  }, [plan]);

  const mappedCount = Object.values(mapping).filter(Boolean).length;
  const actionable = plan.filter((r) => r.status === 'new' || r.status === 'update');
  const skipped = plan.filter((r) => r.status === 'skip');

  const updateMap = (colIdx, targetKey) => {
    setMapping((prev) => {
      const next = { ...prev };
      // Ensure each target field is mapped to at most one column
      if (targetKey) {
        for (const [k, v] of Object.entries(next)) {
          if (v === targetKey) delete next[k];
        }
        next[colIdx] = targetKey;
      } else {
        delete next[colIdx];
      }
      return next;
    });
    setOverrides({});
  };

  const handleApply = () => {
    const selectedNew = plan.filter((r) => r.selected && r.status === 'new').length;
    const selectedUpd = plan.filter((r) => r.selected && r.status === 'update').length;
    const nextList = applyImportPlan(existingItems, plan);
    onApply(nextList, { added: selectedNew, updated: selectedUpd });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={780}
      title={contextLabel ? `Import into ${contextLabel}` : `Import ${module.label}`}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          {activeSheet && (
            <button
              type="button"
              className="btn btn-primary"
              id="apply-portfolio-import"
              disabled={counts.nSel === 0}
              onClick={handleApply}
            >
              <Upload size={15} /> Import {counts.nSel} {counts.nSel === 1 ? 'change' : 'changes'}
            </button>
          )}
        </>
      }
    >
      <div className="import-safe-banner">
        <ShieldCheck size={16} />
        <span>
          <b>100% offline &amp; non-destructive.</b> Your file never leaves this device. Matching entries only update uploaded values — existing passwords, PINs, CVVs, TOTP secrets &amp; notes stay intact, and a rollback snapshot is taken first.
        </span>
      </div>

      {!activeSheet ? (
        <div className="import-picker">
          <button
            type="button"
            className="import-drop"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            id="pick-import-file"
          >
            <FileSpreadsheet size={30} />
            <b>{busy ? 'Reading spreadsheet…' : 'Upload Excel (.xlsx) or CSV (.csv) portfolio file'}</b>
            <small>Works with custom templates or exports from Groww, Zerodha, CAMS, MFCentral, Kuvera &amp; banks</small>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={onPickFile}
          />
          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="import-template-row">
            <div>
              <b>Need a clean starting sheet?</b>
              <small>Download a ready-to-fill CSV template for {module.label} (excludes passwords &amp; PINs for safety).</small>
            </div>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              id="download-import-template"
              onClick={() => downloadCsv(`myownvault-${module.id}-template.csv`, buildTemplateCsv(module))}
            >
              <Download size={14} /> Download Template (.csv)
            </button>
          </div>
        </div>
      ) : (
        <div className="import-review">
          <div className="import-file-bar">
            <FileSpreadsheet size={18} />
            <div className="import-file-meta">
              <b>{fileName}</b>
              <small>{Math.max(0, rows.length - headerRow - 1)} rows detected · {mappedCount} columns mapped</small>
            </div>
            {sheets.length > 1 && (
              <select
                className="input select import-sheet-select"
                value={sheetIdx}
                onChange={(e) => loadSheet(sheets, Number(e.target.value))}
                aria-label="Select worksheet"
              >
                {sheets.map((s, idx) => <option key={s.name + idx} value={idx}>{s.name}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-soft btn-sm" onClick={() => setShowMapper((v) => !v)} id="toggle-col-mapper">
              <SlidersHorizontal size={14} /> Map Columns
              <ChevronDown size={14} style={{ transform: showMapper ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFile}>
              <RefreshCw size={14} /> Change File
            </button>
          </div>

          {showMapper && (
            <div className="import-mapper">
              <div className="import-mapper-head">
                <span>Match your spreadsheet columns to {module.short} fields</span>
                <label className="import-hrow">
                  Header row
                  <select
                    className="input select"
                    value={headerRow}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      setHeaderRow(idx);
                      setMapping(autoMapColumns(rows[idx] || [], module));
                      setOverrides({});
                    }}
                  >
                    {rows.slice(0, Math.min(rows.length, 20)).map((r, idx) => (
                      <option key={idx} value={idx}>
                        Row {idx + 1}: {r.filter(Boolean).slice(0, 3).join(', ').slice(0, 40)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="mapper-grid">
                {headers.map((h, colIdx) => (
                  <div key={colIdx} className="mapper-item">
                    <span className="mapper-col" title={h || `Column ${colIdx + 1}`}>{h || `Column ${colIdx + 1}`}</span>
                    <select
                      className="input select"
                      value={mapping[colIdx] || ''}
                      onChange={(e) => updateMap(colIdx, e.target.value)}
                      aria-label={`Map column ${h || colIdx + 1}`}
                    >
                      <option value="">— Ignore —</option>
                      {importFields.map((f) => (
                        <option key={f.key} value={f.key}>{f.label}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="import-summary">
            <span className="imp-badge imp-new">{counts.nNew} New</span>
            <span className="imp-badge imp-upd">{counts.nUpd} Updates</span>
            {counts.nSame > 0 && <span className="imp-badge imp-same">{counts.nSame} Already up to date</span>}
            {counts.nSkip > 0 && <span className="imp-badge imp-skip">{counts.nSkip} Skipped</span>}
          </div>

          {actionable.length === 0 ? (
            <div className="all-clear">
              <CheckCircle2 size={24} />
              <p>
                {counts.nSame > 0
                  ? `All ${counts.nSame} matched entries are already up to date.`
                  : 'No importable rows matched yet. Open "Map Columns" above to assign your title and value columns.'}
              </p>
            </div>
          ) : (
            <ul className="import-list">
              {actionable.map((r) => (
                <li key={r.rowIndex} className={`import-row import-${r.status}`}>
                  <label className="check import-check">
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) => setOverrides((prev) => ({ ...prev, [r.rowIndex]: e.target.checked }))}
                    />
                  </label>
                  <div className="import-row-body">
                    <div className="import-row-head">
                      <b>{r.title}</b>
                      <span className={`imp-tag imp-${r.status === 'new' ? 'new' : 'upd'}`}>
                        {r.status === 'new' ? 'New tile' : 'Update existing'}
                      </span>
                    </div>
                    {r.status === 'update' ? (
                      <ul className="import-diffs">
                        {r.diffs.map((d) => (
                          <li key={d.key}>
                            <span className="diff-field">{d.label}</span>
                            <span className="diff-old">{fmtVal(d.field, d.from, currency)}</span>
                            <ArrowRight size={11} />
                            <span className="diff-new">{fmtVal(d.field, d.to, currency)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="import-new-meta">
                        {Object.entries(r.patch)
                          .filter(([k]) => k !== module.titleKey)
                          .slice(0, 5)
                          .map(([k, v]) => {
                            const f = module.fields.find((x) => x.key === k);
                            return (
                              <span key={k}>
                                <small>{f?.label.replace(/ \(.*\)/, '') || k}:</small> {fmtVal(f, v, currency)}
                              </span>
                            );
                          })}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {skipped.length > 0 && (
            <details className="import-skipped">
              <summary>{skipped.length} skipped {skipped.length === 1 ? 'row' : 'rows'} (totals or incomplete)</summary>
              <ul>
                {skipped.map((r) => (
                  <li key={r.rowIndex}>
                    <span>Row {r.rowIndex}: <b>{r.title}</b></span>
                    <small>{r.reason}</small>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Modal>
  );
}
