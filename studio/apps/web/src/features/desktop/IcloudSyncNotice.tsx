import { useEffect, useState } from 'react';
import { useI18n } from '../../shared/i18n';
import type { IcloudSyncStatus } from './bridge';

/** iCloud's upload state of `directory`, read again every few seconds while anything is still on its way.
 * Undefined when this is not the desktop app, the folder is unknown, or the reading failed. */
export function useIcloudSyncStatus(directory: string | undefined) {
  const [sync, setSync] = useState<IcloudSyncStatus>();
  const read = window.desktop?.icloudSyncStatus;
  useEffect(() => {
    setSync(undefined);
    if (!directory || !read) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let next: IcloudSyncStatus | undefined;
      try { next = await read({ directory }); } catch { next = undefined; }
      if (!live) return;
      setSync(next);
      // What was just moved takes iCloud minutes; ask again only while something is still waiting.
      if (next?.available && (next.uploading ?? 0) + (next.pending ?? 0) > 0) timer = setTimeout(() => void poll(), 4000);
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [directory, read]);
  return sync;
}

/** How far iCloud has got with the shared location, so "the iPhone cannot see it yet" reads as waiting. */
export function IcloudSyncNotice({ sync }: { sync?: IcloudSyncStatus }) {
  const { t } = useI18n();
  const synced = (sync?.uploaded ?? 0) + (sync?.uploading ?? 0) + (sync?.pending ?? 0);
  if (!sync?.available || !synced) {
    // A folder iCloud does not manage at all never reaches the iPhone; an unreadable or empty one is left alone.
    if (sync?.available && sync.total && synced === 0 && sync.notSynced) return <p className="storage-notice" role="alert">{t('知识库已在 iPhone 共享位置，但这个文件夹没有在 iCloud 云盘里同步，iPhone 收不到。请确认这台 Mac 已登录 iCloud 并打开了 iCloud 云盘。')}</p>;
    return <p className="storage-notice" role="status">{t('知识库已在 iPhone 共享位置。')}</p>;
  }
  const waiting = (sync.uploading ?? 0) + (sync.pending ?? 0);
  return waiting
    ? <p className="storage-notice" role="status">{t('知识库已在 iPhone 共享位置，iCloud 正在上传：已上传 ${uploaded} / ${total} 项。传完后 iPhone 上的 The Way Here 才能读到，通常需要几分钟。', { uploaded: sync.uploaded ?? 0, total: synced })}</p>
    : <p className="storage-notice" role="status">{t('知识库已在 iPhone 共享位置，并已全部上传到 iCloud。在 iPhone 上打开 The Way Here 就能看到。')}</p>;
}
