import type { SourceFolderSummary } from "@the-way-here/shared";
import { useApi } from "../../shared/use-api";

const sourceFoldersEndpoint = "/api/sources/folders?parent=";

export function useSourceFolders(revision = 0) {
  return useApi<SourceFolderSummary[]>(sourceFoldersEndpoint, revision);
}

export function sourceFolderOptions(folders: SourceFolderSummary[] | undefined, currentFolder = ""): string[] {
  return [...new Set([...(folders || []).map((folder) => folder.path), ...(folders ? [] : [currentFolder])].filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "zh-CN"));
}

/**
 * 上次停着的文件夹还在不在：根上的一层（含每个连接的根）根清单里认，不用问；更深一层的才问它上面那一层。
 * 连接的根的上一级是「外部来源」，它不是一个能列的文件夹，拿去问只会被拒。根已经不在清单里的，问也不必问。
 * 根清单还没回来时先当它在，省得页面从「全部记录」闪一下再回到那个文件夹。
 */
export function rememberedFolderParent(remembered: string, roots: SourceFolderSummary[] | undefined): string {
  if (!remembered) return "";
  const parts = remembered.split("/");
  const root = parts[0] === "外部来源" ? parts.slice(0, 2).join("/") : parts[0]!;
  return root !== remembered && (!roots || roots.some((entry) => entry.path === root)) ? parts.slice(0, -1).join("/") : "";
}
