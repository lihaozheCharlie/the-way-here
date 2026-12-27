export type DesktopCommand = "search" | "inspector" | "capture" | "settings" | "detach" | "focus" | "import" | "back" | "forward" | "open-knowledge-base" | `knowledge-base:${number}`;
import type { PhotoLibraryAuthorization, PhotoLibraryFilters, PhotoLibraryImage, PhotoLibrarySearchInput, PhotoLibrarySearchResult } from "@the-way-here/shared";
/** What opening a folder another device put a library into did. Null means the person cancelled. */
export interface OpenedStorage { opened: Array<{ id: string; name: string }>; knowledgeBaseId: string }
export interface DesktopUpdateState {
  version: string;
  status: 'idle' | 'disabled' | 'checking' | 'available' | 'current' | 'unsupported' | 'incompatible' | 'error' | 'downloading' | 'ready' | 'installing' | 'download-error' | 'install-error';
  progress?: number;
  latestVersion?: string;
  minimumSystemVersion?: string;
  size?: number;
  notes?: { zh: string; en: string };
}
export interface DesktopBridge {
  platform: string;
  onPreferenceChange?: (callback: (key: string) => void) => () => void;
  readPreference?: (key: string) => string | null;
  writePreference?: (key: string, value: string, source?: "user" | "legacy-import") => string;
  getUpdateState?: () => Promise<DesktopUpdateState>;
  checkForUpdates?: () => Promise<DesktopUpdateState>;
  downloadUpdate?: () => Promise<void>;
  installUpdate?: () => Promise<boolean>;
  onPrepareUpdate?: (prepare: () => Promise<boolean>) => () => void;
  onResumeAfterUpdate?: (callback: () => void) => () => void;
  onUpdateState?: (callback: (state: DesktopUpdateState) => void) => () => void;
  openPrivacy?: () => Promise<void>;
  photoLibraryStatus?: () => Promise<PhotoLibraryAuthorization>;
  photoLibraryFilters?: () => Promise<PhotoLibraryFilters>;
  authorizePhotoLibrary?: () => Promise<PhotoLibraryAuthorization>;
  searchPhotoLibrary?: (input: PhotoLibrarySearchInput) => Promise<PhotoLibrarySearchResult>;
  photoLibraryImage?: (input: { assetId: string; size: "thumbnail" | "preview"; network: boolean }) => Promise<PhotoLibraryImage>;
  cancelPhotoLibrarySearch?: () => Promise<boolean>;
  retainPhotoLibrary?: (assetIds: string[]) => Promise<boolean>;
  exportPhotoLibrary?: (input: { assetId: string }) => Promise<{ dataUrl: string; cloudOnly: false }>;
  closePhotoLibrary?: () => Promise<void>;
  openPhotoLibrarySettings?: () => Promise<void>;
  pathForDroppedFile?: (file: File) => string;
  requestFolderAccess?: () => Promise<void>;
  chooseSourceDirectory: () => Promise<string | null>;
  pauseSpeech?: (paused: boolean) => Promise<void>;
  startSpeech: () => Promise<void>;
  revealSpeechRecording?: () => Promise<void>;
  onSpeechTranscript?: (callback: (text: string) => void) => () => void;
  onSpeechWarning?: (callback: (message: string) => void) => () => void;
  onSpeechBackup?: (callback: () => void) => () => void;
  onSpeechProgress?: (callback: (percent: number) => void) => () => void;
  onSpeechLevel?: (callback: (level: number) => void) => () => void;
  onSpeechEnded?: (callback: () => void) => () => void;
  stopSpeech: (discard?: boolean) => Promise<string>;
  openWindow: (route: string, kind?: "reader" | "focus" | "settings" | "capture") => Promise<void>;
  onCommand: (callback: (command: DesktopCommand) => void) => () => void;
  setLocale?: (locale: "zh" | "en") => Promise<void>;
  notify: (payload: { title: string; body: string; route: string }) => Promise<void>;
  setBadge: (count: number) => Promise<void>;
  revealWorkspace: () => Promise<void>;
  revealPath?: (targetPath: string) => Promise<void>;
  moveStorage?: () => Promise<boolean>;
  moveStorageToPhone?: () => Promise<boolean>;
  openStorage?: () => Promise<OpenedStorage | null>;
  openSharedStorage?: (destination: string) => Promise<OpenedStorage | null>;
  icloudSyncStatus?: (input: { directory: string }) => Promise<IcloudSyncStatus>;
}
/** What iCloud has uploaded from the iPhone shared location. `available` is false off macOS. */
export interface IcloudSyncStatus { available: boolean; total?: number; uploaded?: number; uploading?: number; pending?: number; notSynced?: number; unreadable?: number }
declare global { interface Window { desktop?: DesktopBridge } }
export function openDesktopWindow(route: string, kind: "reader" | "focus" | "settings" | "capture" = "reader") {
  if (window.desktop) return window.desktop.openWindow(route, kind);
  window.open(route, "_blank", "noopener,noreferrer");
}
