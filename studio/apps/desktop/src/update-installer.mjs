// electron-updater verifies the ZIP checksum; Squirrel.Mac verifies the app's
// signing identity before replacing it. The renderer never supplies a URL/path.
import { isReleaseAssetURL, RELEASE_MANIFEST_BASE, SITE_MANIFEST_BASE } from './updates.mjs';
export function createMacInstaller({ createUpdater, onError = () => {} } = {}) {
  let updater, cancellation, failed, reportProgress, disposed = false, downloaded = false, asset;
  return {
    async download(version, artifact, progress) {
      if (disposed) throw new Error('Updater closed');
      cancellation?.cancel(); updater?.closeServerIfExists();
      const make = createUpdater || (async options => { const { default: module } = await import('electron-updater'); return new module.MacUpdater(options); });
      reportProgress = progress;
      // The official site's manifest is the primary source; it names the ZIP through GitHub's API,
      // which serves the asset itself when asked for octet-stream. The release copy only serves
      // networks that cannot reach the site.
      for (const [base, releaseCopy] of [[SITE_MANIFEST_BASE(version), false], [RELEASE_MANIFEST_BASE(version), true]]) {
        const options = { provider:'generic', url:base, useMultipleRangeRequest:false, requestHeaders:{ accept:'application/octet-stream' } };
        failed = undefined; downloaded = false; asset = undefined;
        if (!updater) {
          updater = await make(options);
          if (disposed) throw new Error('Updater closed');
          updater.on('error', error => { failed = error; onError(error); });
          updater.on('download-progress', event => reportProgress?.(event.percent));
          // The updater only accepts a manifest entry whose address ends in .zip, so the entry keeps
          // the file name and only the transfer is pointed at the API address.
          const executor = updater.httpExecutor, transfer = executor.download.bind(executor);
          executor.download = (url, destination, settings) => transfer(new URL(asset ?? url), destination, settings);
        } else updater.setFeedURL(options);
        updater.autoDownload = false; updater.autoInstallOnAppQuit = false; updater.autoRunAppAfterInstall = true;
        updater.allowDowngrade = false; updater.allowPrerelease = false; updater.disableDifferentialDownload = true;
        let result;
        try {
          result = await updater.checkForUpdates();
          if (disposed) throw new Error('Updater closed');
          if (!result || result.updateInfo.version !== version) throw new Error('Update version changed');
          const file = result.updateInfo.files?.length === 1 ? result.updateInfo.files[0] : undefined;
          const api = result.updateInfo.assetApiUrl;
          if (!file || new URL(file.url, base).href !== base + artifact.filename || file.sha512 !== artifact.sha512 || file.size !== artifact.size || (!releaseCopy && !isReleaseAssetURL(api))) throw new Error('Update metadata mismatch');
          if (!releaseCopy) asset = api;
        } catch (error) { if (disposed || releaseCopy) throw error; continue; }
        cancellation = result.cancellationToken;
        await updater.downloadUpdate(cancellation);
        if (failed) throw failed;
        downloaded = true;
        return;
      }
    },
    install() { if (disposed || !updater || !downloaded) throw new Error('Update unavailable'); failed = undefined; updater.quitAndInstall(); },
    dispose() { disposed = true; cancellation?.cancel(); updater?.closeServerIfExists(); updater?.removeAllListeners(); updater?.on('error', () => {}); },
  };
}
