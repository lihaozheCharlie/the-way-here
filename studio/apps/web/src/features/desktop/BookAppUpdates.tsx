import { useEffect, useState } from 'react';
import { useI18n } from '../../shared/i18n';
import { SheetHeading } from './sheet-controls';
import type { DesktopUpdateState } from './bridge';

export function useUpdates() {
  const [state, setState] = useState<DesktopUpdateState>();
  const [actionError, setActionError] = useState(false);
  useEffect(() => {
    let active = true;
    let received = false;
    const receive = (value: DesktopUpdateState) => { received = true; if (active) { setState(value); setActionError(false); } };
    const unsubscribe = window.desktop?.onUpdateState?.(receive);
    void window.desktop?.getUpdateState?.().then(value => { if (!received) receive(value); }).catch(() => { if (active && !received) setState({version:'?', status:'error'}); });
    return () => { active = false; unsubscribe?.(); };
  }, []);
  async function check() {
    setActionError(false);
    setState(previous => previous ? { ...previous, status:'checking' } : previous);
    try { const value = await window.desktop?.checkForUpdates?.(); if (value) setState(value); }
    catch { setActionError(true); setState(previous => previous ? { ...previous, status:'error' } : previous); }
  }
  async function download() {
    setActionError(false);
    try { if (state && ['ready','installing','install-error'].includes(state.status)) await window.desktop?.installUpdate?.(); else await window.desktop?.downloadUpdate?.(); } catch { setActionError(true); }
  }
  return { state, actionError, check, download };
}
export function BookAppUpdatePreferences() {
  const { t, locale } = useI18n();
  const { state, actionError, check, download } = useUpdates();
  if (!window.desktop?.getUpdateState || state?.status === 'disabled') return null;
  const busy = !state || ['checking','downloading','ready','installing'].includes(state.status);
  const found = state && ['available','downloading','ready','installing','download-error','install-error'].includes(state.status);
  const underway = state && ['downloading','ready','installing','download-error','install-error'].includes(state.status);
  const notes = found ? state.notes?.[locale] || state.notes?.zh : '';
  return <section className="sps-group app-update-preferences" aria-labelledby="app-update-heading">
    <SheetHeading kind="update" id="app-update-heading" title={t('应用更新')} description={t('自动检查新版，下载完成后自动重启安装。')} />
    <div className="srow">
      <span><b>{t('当前版本 ${version}', { version: state?.version || '…' })}</b>
        <small role="status" aria-live="polite">{state?.status === 'checking' ? t('正在检查更新…')
          : state?.status === 'current' ? t('当前已是最新版本')
          : found ? <>{t('发现新版本 ${version}', { version: state.latestVersion })}{state.size ? ` · ${Math.ceil(state.size / 1_000_000)} MB` : ''}{underway ? ` · ${updateLabel(state, t)}` : ''}</>
          : state?.status === 'incompatible' ? t('新版需要 macOS ${version} 或更新版本', { version: state.minimumSystemVersion })
          : state?.status === 'unsupported' ? t('暂时没有适合这台 Mac 的更新安装包。')
          : state?.status === 'error' ? t('暂时无法检查更新，请稍后重试。') : ''}</small></span>
      <div className="acts">
        {state && ['available','download-error','install-error'].includes(state.status) ? <button type="button" className="sbtn hot" onClick={() => void download()}>{updateLabel(state, t)}</button> : null}
        <button type="button" className="sbtn" disabled={busy} onClick={() => void check()}>{t('检查更新')}</button>
      </div>
    </div>
    {notes ? <p className="fine app-update-notes">{notes}</p> : null}
    {actionError ? <p className="fine" role="alert">{t('未能完成操作，请检查网络后重试。')}</p> : null}
    <small className="fine app-update-hint">{t('下载后自动重启安装；录音、保存或任务进行中时，会等待完成。')}</small>
  </section>;
}
/** 有新版、下载中、等着安装或者失败时给一句话，别的时候不出声。给书外面的提示用，偏好设置里的那一组自己写。 */
export function updateNotice(state: DesktopUpdateState | undefined, actionError: boolean, t: ReturnType<typeof useI18n>['t']): string {
  if (!state || !['available','downloading','ready','installing','download-error','install-error'].includes(state.status)) return '';
  if (actionError || ['download-error','install-error'].includes(state.status)) return t('更新失败，请点击重试。');
  return [updateLabel(state, t), state.status === 'available' ? t('下载完成后将自动重启并安装更新。') : ''].filter(Boolean).join(' ');
}

function updateLabel(state: DesktopUpdateState, t: ReturnType<typeof useI18n>['t']) {
  if (state.status === 'downloading') return t('下载中 ${percent}%', {percent:Math.floor(state.progress || 0)});
  if (state.status === 'ready') return t('已下载，等待空闲安装');
  if (state.status === 'installing') return t('正在安装…');
  if (state.status === 'download-error') return t('重试下载');
  if (state.status === 'install-error') return t('重试安装');
  return t('下载更新');
}
