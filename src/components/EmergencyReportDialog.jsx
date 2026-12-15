import { useMemo, useState } from 'react';
import { Download, Printer, ShieldCheck } from 'lucide-react';
import { Modal } from './ui.jsx';
import { DEFAULT_HOLDERS } from '../data/schema.js';
import { buildEmergencyReport, renderEmergencyReportHtml } from '../lib/emergencyReport.js';
import { useVault } from '../state/VaultContext.jsx';
import { useUI } from '../state/UIContext.jsx';

export default function EmergencyReportDialog({ open, onClose }) {
  const { vault } = useVault();
  const { toast, holderFilter } = useUI();
  const holders = vault?.settings?.holders?.length ? vault.settings.holders : DEFAULT_HOLDERS;
  const [scope, setScope] = useState(() => (holderFilter && holderFilter !== 'all' ? holderFilter : 'all'));
  const [includeAmounts, setIncludeAmounts] = useState(true);
  const [maskAccountIds, setMaskAccountIds] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);

  const report = useMemo(
    () => buildEmergencyReport(vault, { holderId: scope, includeAmounts, maskAccountIds, includeNotes }),
    [vault, scope, includeAmounts, maskAccountIds, includeNotes],
  );

  const totalRows = report.sections.reduce((a, s) => a + s.count, 0);

  const downloadHtml = () => {
    const html = renderEmergencyReportHtml(report);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `myownvault-family-summary-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Redacted Family Summary downloaded');
  };

  const printReport = () => {
    const html = renderEmergencyReportHtml(report);
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.srcdoc = html;
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        downloadHtml();
      }
      setTimeout(() => frame.remove(), 2000);
    };
    document.body.appendChild(frame);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={720}
      title="Family & Nominee Emergency Summary"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
          <button type="button" className="btn btn-soft" onClick={downloadHtml} disabled={totalRows === 0} id="download-emergency-html">
            <Download size={15} /> Save Offline HTML
          </button>
          <button type="button" className="btn btn-primary" onClick={printReport} disabled={totalRows === 0} id="print-emergency-report">
            <Printer size={15} /> Print / Save PDF
          </button>
        </>
      }
    >
      <div className="import-safe-banner">
        <ShieldCheck size={16} />
        <span>
          <b>Zero secrets included.</b> All passwords, PINs, CVVs, card numbers, 2FA secrets, and Personal Vault (Logins &amp; PINs) are strictly stripped out. Only asset locations, institutions, nominees, helplines &amp; policy/folio references are included.
        </span>
      </div>

      <div className="emerg-opts">
        <label className="emerg-scope">
          <span>Holder scope</span>
          <select className="input select" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="all">All Family Members</option>
            {holders.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>
        <div className="emerg-checks">
          <label className="check">
            <input type="checkbox" checked={includeAmounts} onChange={(e) => setIncludeAmounts(e.target.checked)} />
            <span>Include balances &amp; valuations</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={maskAccountIds} onChange={(e) => setMaskAccountIds(e.target.checked)} />
            <span>Mask account / folio IDs (last 4 only)</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
            <span>Include Additional Notes</span>
          </label>
        </div>
      </div>

      {totalRows === 0 ? (
        <p className="muted pad">No financial entries found for this holder selection.</p>
      ) : (
        <div className="emerg-preview">
          <div className="emerg-preview-head">
            <b>Preview · {report.scopeLabel}</b>
            <small>{report.sections.length} categories · {totalRows} entries</small>
          </div>
          {report.sections.map((sec) => (
            <div key={sec.id} className="emerg-sec">
              <div className="emerg-sec-head">
                <b>{sec.label} ({sec.count})</b>
                {sec.total && <span>{sec.total}</span>}
              </div>
              <ul>
                {sec.rows.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.title}</b>
                      <small>
                        {r.holderName}
                        {r.subtitle ? ` · ${r.subtitle}` : ''}
                        {r.reference ? ` · ${r.reference}` : ''}
                        {r.nominee ? ` · Nominee: ${r.nominee}` : ''}
                      </small>
                    </div>
                    {r.headlineValue && <span className="emerg-amt">{r.headlineValue}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
