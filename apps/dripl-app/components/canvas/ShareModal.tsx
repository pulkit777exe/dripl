'use client';

import { useState } from 'react';
import { X, Link2, Users, Check, Copy } from 'lucide-react';
import { useShareLink, type SharePermission } from '@/hooks/useShareLink';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import { apiClient } from '@/lib/api';
import { CanvasModal } from './CanvasModal';
import { SharePermissionToggle } from './SharePermissionToggle';

interface Collaborator {
  userId: string;
  userName: string;
  color: string;
}

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** An empty file ID uses the local canvas snapshot flow. */
  fileId: string;
  canRevokeShare?: boolean;
  createSnapshotLink?: () => Promise<string>;
  onCollaborate?: () => void | Promise<void>;
  onStopCollaboration?: () => void;
  feedbackMessage?: string | null;
  errorMessage?: string | null;
  isCollaborating?: boolean;
  roomId?: string | null;
  collaborators?: Collaborator[];
}

export function ShareModal({
  isOpen,
  onClose,
  fileId,
  canRevokeShare = false,
  createSnapshotLink,
  onCollaborate,
  onStopCollaboration,
  feedbackMessage,
  errorMessage,
  isCollaborating = false,
  roomId,
  collaborators = [],
}: ShareModalProps) {
  const [roomCopyStatus, setRoomCopyStatus] = useState('');
  const [permission, setPermission] = useState<SharePermission>('view');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState('');
  const [revoked, setRevoked] = useState(false);
  const share = useShareLink(fileId, createSnapshotLink);

  const { isVisible, modalState } = useModalAnimation(isOpen);

  const handleShare = async () => {
    setRevoked(false);
    setRevokeError('');
    await share.generate(permission);
  };

  const handleRevoke = async () => {
    setRevoking(true);
    setRevokeError('');
    try {
      await apiClient.revokeShare(fileId);
      share.reset();
      setConfirmRevoke(false);
      setRevoked(true);
    } catch {
      setRevokeError('Could not turn off link sharing. Try again.');
    } finally {
      setRevoking(false);
    }
  };

  const handleCollaborate = async () => {
    await onCollaborate?.();
  };

  const collabUrl = roomId
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/canvas/${roomId}`
    : '';

  const handleCopyLink = async () => {
    await share.copy();
  };

  const isBusy = share.isLoading || revoking;
  const shareButtonLabel = share.isLoading
    ? 'Creating link…'
    : share.url
      ? 'Regenerate link'
      : fileId
        ? 'Share'
        : 'Create snapshot link';

  if (!isVisible) return null;

  return (
    <CanvasModal
      className={modalState}
      onClose={onClose}
      labelledBy="share-modal-title"
      overlayStyle={{ backgroundColor: 'rgba(0, 0, 0, 0.3)' }}
      contentClassName="rounded-xl shadow-lg w-[min(440px,calc(100vw-2rem))] max-h-[85dvh] overflow-y-auto"
      contentStyle={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
    >
      <div
        className="flex items-center justify-between px-5 py-3.5"
        style={{ borderBottom: '1px solid var(--color-panel-border)' }}
      >
        <h2
          id="share-modal-title"
          className="text-[15px] font-semibold"
          style={{ color: 'var(--color-panel-text)' }}
        >
          Share
        </h2>
        <button
          onClick={onClose}
          type="button"
          className="canvas-tool-button rounded-md p-1 transition-colors"
          style={{ color: 'var(--color-panel-text)' }}
          aria-label="Close share dialog"
          onMouseEnter={e => {
            e.currentTarget.style.color = 'var(--color-panel-text)';
            e.currentTarget.style.backgroundColor = '#E8E5DE';
          }}
          onMouseLeave={e => {
            e.currentTarget.style.color = 'var(--color-panel-text)';
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
        >
          <X size={18} />
        </button>
      </div>

      <div className="p-5 space-y-4">
        <p className="text-[13px]" style={{ color: 'var(--color-panel-text)' }}>
          {isCollaborating
            ? 'Share the link below or invite others to collaborate.'
            : fileId
              ? 'Choose what people with the link can do.'
              : 'Share a copy of your canvas as it looks now.'}
        </p>

        {!isCollaborating && fileId && (
          <SharePermissionToggle value={permission} onChange={setPermission} disabled={isBusy} />
        )}

        {!isCollaborating && share.url && (
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium" style={{ color: 'var(--color-panel-text)' }}>
              {fileId
                ? share.permission === 'edit'
                  ? 'Editable link'
                  : 'View-only link'
                : 'Snapshot link'}
            </label>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={share.url}
                aria-label="Shareable link"
                className="min-w-0 flex-1 px-3 py-2 rounded-md text-[12px] bg-transparent outline-none truncate"
                style={{
                  border: '1px solid var(--color-panel-border)',
                  color: 'var(--color-panel-text)',
                }}
                onClick={e => (e.target as HTMLInputElement).select()}
              />
              <button
                onClick={handleCopyLink}
                className="flex items-center gap-1.5 px-3 py-2 rounded-md text-[12px] font-medium transition-colors shrink-0"
                style={{
                  backgroundColor: share.copied ? '#FAE8E5' : '#E8462A',
                  color: share.copied ? '#E8462A' : '#ffffff',
                  border: share.copied ? '1px solid #E8462A' : 'none',
                }}
                aria-label="Copy share link to clipboard"
                disabled={isBusy}
              >
                {share.copied ? <Check size={12} /> : <Copy size={12} />}
                {share.copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            {share.expiresAt && (
              <p className="text-[11px]" style={{ color: 'var(--color-panel-text)' }}>
                This link expires on {new Date(share.expiresAt).toLocaleString()}.
              </p>
            )}
          </div>
        )}

        {!isCollaborating && canRevokeShare && fileId && (
          <div className="space-y-2 text-[13px]">
            {confirmRevoke ? (
              <>
                <p>Existing links to this board will stop working.</p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    className="canvas-chrome-btn px-3 py-2"
                    disabled={isBusy}
                    onClick={handleRevoke}
                  >
                    {revoking ? 'Turning off…' : 'Turn off link sharing'}
                  </button>
                  <button
                    type="button"
                    className="underline"
                    disabled={isBusy}
                    onClick={() => {
                      setConfirmRevoke(false);
                      setRevokeError('');
                    }}
                  >
                    Keep sharing
                  </button>
                </div>
              </>
            ) : revoked ? (
              <p role="status">Link sharing is off.</p>
            ) : (
              <button
                type="button"
                className="underline"
                disabled={isBusy}
                onClick={() => setConfirmRevoke(true)}
              >
                Turn off link sharing
              </button>
            )}
            {revokeError && <p role="alert">{revokeError}</p>}
          </div>
        )}

        {isCollaborating ? (
          <button
            onClick={() => {
              onStopCollaboration?.();
              onClose();
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] font-medium rounded-md transition-colors"
            style={{ backgroundColor: '#C0392B', color: '#ffffff' }}
          >
            <Users size={16} />
            Stop Collaboration
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              onClick={handleShare}
              disabled={isBusy || confirmRevoke}
              className="flex-1 flex items-center gap-3 px-3 py-2.5 text-[13px] font-medium rounded-md transition-colors disabled:opacity-50"
              style={{ backgroundColor: '#E8462A', color: '#ffffff' }}
            >
              {isBusy ? <Check size={16} className="animate-pulse" /> : <Link2 size={16} />}
              {shareButtonLabel}
            </button>
            <button
              onClick={handleCollaborate}
              disabled={isBusy}
              className="flex-1 flex items-center gap-3 px-3 py-2.5 text-[13px] font-medium rounded-md transition-colors disabled:opacity-50"
              style={{
                border: '1px solid var(--color-panel-border)',
                backgroundColor: 'var(--color-panel-bg)',
                color: 'var(--color-panel-text)',
              }}
            >
              <Users size={16} />
              Collaborate
            </button>
          </div>
        )}

        {isCollaborating && collaborators.length > 0 && (
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium" style={{ color: 'var(--color-panel-text)' }}>
              {collaborators.length === 1
                ? '1 collaborator'
                : `${collaborators.length} collaborators`}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {collaborators.map(collab => (
                <div
                  key={collab.userId}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
                  style={{
                    backgroundColor: `${collab.color}18`,
                    border: `1px solid ${collab.color}40`,
                    color: collab.color,
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: collab.color }}
                  />
                  {collab.userName}
                </div>
              ))}
            </div>
          </div>
        )}

        {isCollaborating && collabUrl && (
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium" style={{ color: 'var(--color-panel-text)' }}>
              Collaboration link
            </label>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={collabUrl}
                aria-label="Collaboration link"
                className="min-w-0 flex-1 px-3 py-2 rounded-md text-[12px] bg-transparent outline-none truncate"
                style={{
                  border: '1px solid var(--color-panel-border)',
                  color: 'var(--color-panel-text)',
                }}
                onFocus={event => event.currentTarget.select()}
              />
              <button
                type="button"
                className="canvas-chrome-btn px-3 py-2 shrink-0"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(collabUrl);
                    setRoomCopyStatus('Copied');
                  } catch {
                    setRoomCopyStatus('Could not copy. Select the link and copy it.');
                  }
                }}
              >
                Copy
              </button>
            </div>
            {roomCopyStatus && (
              <p role="status" className="text-xs">
                {roomCopyStatus}
              </p>
            )}
          </div>
        )}

        <button
          onClick={onClose}
          disabled={isBusy}
          className="w-full py-2 text-[13px] font-medium rounded-md transition-colors disabled:opacity-50"
          style={{
            border: '1px solid var(--color-panel-border)',
            backgroundColor: 'var(--color-panel-bg)',
            color: 'var(--color-panel-text)',
          }}
        >
          {isCollaborating ? 'Close' : 'Cancel'}
        </button>
      </div>

      {feedbackMessage && (
        <div className="px-5 pb-5">
          <div
            className="flex items-center gap-2 px-3 py-2 rounded-md"
            style={{ backgroundColor: '#FAE8E5', border: '1px solid #E8462A' }}
          >
            <Check size={14} style={{ color: '#E8462A' }} />
            <span className="text-[12px] font-medium" style={{ color: '#E8462A' }}>
              {feedbackMessage}
            </span>
          </div>
        </div>
      )}
      {(errorMessage || share.error) && (
        <div role="alert" className="px-5 pb-5">
          <div
            className="flex items-center gap-2 px-3 py-2 rounded-md"
            style={{ backgroundColor: '#FAE8E5', border: '1px solid #E8462A' }}
          >
            <X size={14} style={{ color: '#E8462A' }} />
            <span className="text-[12px] font-medium" style={{ color: '#E8462A' }}>
              {errorMessage || share.error}
            </span>
          </div>
        </div>
      )}
    </CanvasModal>
  );
}
