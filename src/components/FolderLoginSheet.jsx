import { useState } from 'react';
import { FolderKey, Globe, Trash2, Wand2 } from 'lucide-react';
import { Sheet } from './ui.jsx';
import { SecretInput } from './fields.jsx';
import { matchInstitution } from '../data/institutions.js';
import { isValidTotpSecret } from '../crypto/totp.js';
import { safeUrl } from '../lib/format.js';
import { useUI } from '../state/UIContext.jsx';

export default function FolderLoginSheet({ folder, module, onSave, onRemove, onClose }) {
  const { toast } = useUI();
  const existing = folder.profile || null;
  const matchedInst = matchInstitution(folder.institution || folder.label);
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState(() => ({
    userId: existing?.userId || '',
    password: existing?.password || '',
    totpSecret: existing?.totpSecret || '',
    portalNickname: existing?.portalNickname || (matchedInst ? `${matchedInst.name} Portal` : ''),
    portalUrl: existing?.portalUrl || matchedInst?.url || '',
    notes: existing?.notes || '',
  }));
  const [errors, setErrors] = useState({});

  const close = () => {
    setOpen(false);
    setTimeout(onClose, 280);
  };

  const set = (key, val) => {
    setDraft((d) => ({ ...d, [key]: val }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const handleSave = (ev) => {
    ev?.preventDefault();
    const e = {};
    if (draft.portalUrl.trim() && !safeUrl(draft.portalUrl)) e.portalUrl = 'Enter a valid http(s) address';
    if (draft.totpSecret.trim() && !isValidTotpSecret(draft.totpSecret)) e.totpSecret = 'Invalid TOTP secret';
    setErrors(e);
    if (Object.keys(e).length) return toast('Please fix the highlighted fields', 'danger');

    const clean = {};
    if (draft.userId.trim()) clean.userId = draft.userId.trim();
    if (draft.password.trim()) clean.password = draft.password.trim();
    if (draft.totpSecret.trim()) clean.totpSecret = draft.totpSecret.trim();
    if (draft.portalNickname.trim()) clean.portalNickname = draft.portalNickname.trim();
    if (draft.portalUrl.trim()) clean.portalUrl = safeUrl(draft.portalUrl);
    if (draft.notes.trim()) clean.notes = draft.notes.trim();

    if (Object.keys(clean).length === 0) {
      onRemove?.();
      toast('Folder login cleared');
    } else {
      onSave({ ...clean, updatedAt: Date.now() });
      toast(`Folder login saved for ${folder.label}`);
    }
    close();
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={`Folder Login · ${folder.label}`}
      subtitle={`${module.label} · Stored once for all ${folder.count} ${folder.count === 1 ? 'holding' : 'holdings'} in this folder`}
      icon={<span className="chip" style={{ '--hue': module.hue }}><FolderKey size={20} /></span>}
      footer={
        <>
          {existing && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginRight: 'auto', color: 'var(--danger)' }}
              onClick={() => {
                onRemove?.();
                toast('Folder login removed');
                close();
              }}
            >
              <Trash2 size={14} /> Clear Login
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="submit" form="folder-login-form" className="btn btn-primary" id="save-folder-login">
            Save folder login
          </button>
        </>
      }
    >
      <form id="folder-login-form" onSubmit={handleSave} noValidate>
        <p className="muted small pad-b">
          Save your broker / demat / AMC credentials once at the folder level — tap-to-copy pills &amp; Vault-Assist appear right on this folder without repeating logins on every stock or fund.
        </p>

        <section className="form-section">
          <h4 className="form-section-title">Folder Credentials</h4>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="fl-userId">Login / Client / User ID</label>
              <input
                id="fl-userId"
                className="input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="e.g. ZX1234 or email"
                value={draft.userId}
                onChange={(e) => set('userId', e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="fl-password">Password</label>
              <SecretInput id="fl-password" type="secret" value={draft.password} onChange={(v) => set('password', v)} />
            </div>
            <div className={`field full ${errors.totpSecret ? 'has-error' : ''}`}>
              <label htmlFor="fl-totp">TOTP 2FA Secret (optional)</label>
              <SecretInput id="fl-totp" type="totp" value={draft.totpSecret} onChange={(v) => set('totpSecret', v)} />
              {errors.totpSecret && <span className="field-error">{errors.totpSecret}</span>}
            </div>
          </div>
        </section>

        <section className="form-section">
          <h4 className="form-section-title">Broker / AMC Portal Link</h4>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="fl-nick">Portal Nickname</label>
              <input
                id="fl-nick"
                className="input"
                type="text"
                autoComplete="off"
                placeholder="e.g. Zerodha Kite"
                value={draft.portalNickname}
                onChange={(e) => set('portalNickname', e.target.value)}
              />
            </div>
            <div className={`field full ${errors.portalUrl ? 'has-error' : ''}`}>
              <label htmlFor="fl-url">Official Portal URL</label>
              <div className="input-wrap">
                <Globe size={16} className="input-icon" />
                <input
                  id="fl-url"
                  className="input has-icon"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://"
                  value={draft.portalUrl}
                  onChange={(e) => set('portalUrl', e.target.value)}
                />
              </div>
              {errors.portalUrl && <span className="field-error">{errors.portalUrl}</span>}
              {!existing?.portalUrl && matchedInst && (
                <span className="auto-note"><Wand2 size={13} /> Auto-filled from offline dictionary for {matchedInst.name}</span>
              )}
            </div>
          </div>
        </section>

        <section className="form-section">
          <h4 className="form-section-title">Folder Notes</h4>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="fl-notes">Additional Notes (Demat BO ID, CDSL TPIN, Support PIN…)</label>
              <textarea
                id="fl-notes"
                className="input"
                rows={3}
                placeholder="Optional notes shared across this folder…"
                value={draft.notes}
                onChange={(e) => set('notes', e.target.value)}
              />
            </div>
          </div>
        </section>
      </form>
    </Sheet>
  );
}
