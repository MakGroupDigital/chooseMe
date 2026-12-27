import React, { useState } from 'react';
import { Flag, UserX, X } from 'lucide-react';
import { REPORT_REASONS, blockUser, submitReport } from '../services/moderationService';

interface ReportSheetProps {
  open: boolean;
  onClose: () => void;
  reporterId: string;
  targetUserId?: string;
  targetUserName?: string;
  contentId?: string;
  contentPath?: string;
  contentUrl?: string;
}

/** Feuille de signalement de contenu et de blocage d'utilisateur (exigence Google Play UGC). */
const ReportSheet: React.FC<ReportSheetProps> = ({
  open,
  onClose,
  reporterId,
  targetUserId,
  targetUserName,
  contentId,
  contentPath,
  contentUrl,
}) => {
  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!open) return null;

  const close = () => {
    setMessage(null);
    setBusy(false);
    onClose();
  };

  const handleReport = async () => {
    setBusy(true);
    try {
      const result = await submitReport({ reporterId, targetUserId, contentId, contentPath, contentUrl, reason });
      setMessage(result === "saved" ? "Merci. Votre signalement a été enregistré." : "Votre application e-mail va s’ouvrir pour envoyer le signalement.");
    } catch {setMessage("Impossible de signaler : reconnectez-vous.");} finally {setBusy(false);}

  };

  const handleBlock = async () => {
    if (!targetUserId) return;
    const confirmed = window.confirm(`Bloquer ${targetUserName || 'cet utilisateur'} ? Ses publications ne s'afficheront plus dans votre fil.`);
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await blockUser(reporterId, targetUserId);
      setMessage(result === "synced" ? `${targetUserName || "Cet utilisateur"} a été bloqué.` : "Bloqué sur cet appareil. Synchronisation serveur indisponible.");
    } catch {setMessage("Impossible de bloquer cet utilisateur.");} finally {setBusy(false);}

  };

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/70" onClick={close}>
      <div
        className="w-full max-w-md rounded-t-3xl border border-white/10 bg-[#0A0A0A] p-5 pb-8"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Signaler ou bloquer</h2>
          <button onClick={close} className="rounded-full bg-white/10 p-2 text-white" aria-label="Fermer">
            <X size={18} />
          </button>
        </div>

        {message ? (
          <div className="space-y-4">
            <p className="text-sm text-white/80">{message}</p>
            <button onClick={close} className="w-full rounded-2xl bg-[#19DB8A] py-3 font-semibold text-black">OK</button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-widest text-white/40">Motif du signalement</p>
              {REPORT_REASONS.map((item) => (
                <label key={item} className="flex items-center gap-3 rounded-2xl border border-white/5 bg-[#111111] px-3 py-2.5 text-sm text-white">
                  <input
                    type="radio"
                    name="report-reason"
                    checked={reason === item}
                    onChange={() => setReason(item)}
                    className="accent-[#19DB8A]"
                  />
                  {item}
                </label>
              ))}
            </div>

            <button
              onClick={handleReport}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#19DB8A] py-3 font-semibold text-black disabled:opacity-50"
            >
              <Flag size={16} />
              Signaler ce contenu
            </button>

            {targetUserId && targetUserId !== reporterId && (
              <button
                onClick={handleBlock}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 py-3 font-semibold text-red-400 disabled:opacity-50"
              >
                <UserX size={16} />
                Bloquer {targetUserName || 'cet utilisateur'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportSheet;
