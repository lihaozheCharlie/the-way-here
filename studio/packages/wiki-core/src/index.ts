export { loadVaultConfig } from "./config.js";
export { categoryForPath, pageIdForPath } from "./page-paths.js";
export { normalizeFrontmatterProperties, extractSections, extractSectionBlocks, extractWikiLinks } from "./markdown.js";
export { WikiIndex, type UnavailableFile } from "./wiki-index.js";

export { readExternalSource, isExternalSourcePath, EXTERNAL_SOURCE_FOLDER } from "./external-sources.js";
export { bodyLines, datesIn, evidenceTime, type EvidencePage } from "./evidence-metadata.js";
export { buildEvidenceProfiles, searchEvidenceGroups, parseRetrievalPolicy, type RetrievalPolicy } from "./evidence-retrieval.js";
export { createEvidenceSnapshot } from "./evidence-snapshot.js";
export { diaryEntityLinks, linkDiaryEntities } from "./diary-entities.js";
export { validateFrozenSourceReferences, type FrozenSourceReference } from "./frozen-references.js";
export { buildDreamEvidence, dreamGroundPageId, dreamRecordDate, dreamStoryBiblePageId, withDreamGroundFacts, withDreamStoryBible } from "./dream-evidence.js";
export { contentBase, declaredContentBase, resolveContentPath, isInsideContentBase, expandHomePath, contentDirectory } from "./content-base.js";
