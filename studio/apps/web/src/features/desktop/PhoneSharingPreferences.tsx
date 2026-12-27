import { useState } from 'react';
import { api } from '../../api';
import { useApi } from '../../shared/use-api';
import { useI18n } from '../../shared/i18n';
import { PreferenceHeading } from './PreferenceHeading';
import { IcloudSyncNotice, useIcloudSyncStatus } from './IcloudSyncNotice';
import './storage-preferences.css';

interface PhoneCaptureStatus { knowledgeBaseId: string; autoBuild: boolean; shared: boolean; waiting: number; contentRoot?: string }

/** The iPhone writes records into the same library; this Mac registers and builds them. */
export function PhoneSharingPreferences() {
  const { t } = useI18n();
  const [revision, setRevision] = useState(0);
  const { data: status, error } = useApi<PhoneCaptureStatus>('/api/phone-captures', revision);
  const sync = useIcloudSyncStatus(status?.shared ? status.contentRoot : undefined);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function run(operation: () => Promise<unknown>) {
    setBusy(true); setFeedback('');
    try { await operation(); }
    catch (failure) { setFeedback(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); setRevision(value => value + 1); }
  }
  return <section className="preferences-group storage-preferences" aria-labelledby="phone-sharing-heading">
    <PreferenceHeading kind="phone" id="phone-sharing-heading" title={t('iPhone')} description={t('iPhone 上的 The Way Here 只记录和阅读；整理与构建由这台 Mac 完成。')} />
    {error ? <p className="storage-notice" role="alert">{t(error)}</p> : !status ? <p className="storage-notice" role="status">{t('正在读取…')}</p> : <>
      {status.shared && <IcloudSyncNotice sync={sync} />}
      {!status.shared && window.desktop?.moveStorageToPhone && <div className="storage-move">
        <div><p>{t('iPhone 只能读到 iCloud 云盘里 The Way Here 的共享文件夹。')}</p><p>{t('移过去之后，iPhone 与这台 Mac 使用同一份知识库。')}</p></div>
        <button type="button" className="storage-action" disabled={busy} onClick={() => void run(() => window.desktop!.moveStorageToPhone!())}>{t('移到 iPhone 共享位置…')}</button>
      </div>}
      <label className="preference-row"><span><b>{t('自动构建 iPhone 记录')}</b><small>{status.waiting > 0 ? t('${count} 份 iPhone 记录等待构建。', { count: status.waiting }) : status.autoBuild ? t('知识库空闲时自动开始，每次最多 10 份；失败的记录留在待构建里，由你决定是否重试。') : t('已关闭。iPhone 的记录只登记，不构建。')}</small></span>
        <input type="checkbox" role="switch" checked={status.autoBuild} disabled={busy} onChange={event => void run(async () => { await api('/api/phone-captures', { method: 'PUT', body: JSON.stringify({ knowledgeBaseId: status.knowledgeBaseId, autoBuild: event.target.checked }) }); })} /></label>
    </>}
    {feedback && <p className="storage-feedback" role="alert">{feedback}</p>}
  </section>;
}
