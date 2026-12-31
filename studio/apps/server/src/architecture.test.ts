import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isBuiltin } from "node:module";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const allowedPackages: Record<string, string[]> = {
  "apps/web": ["shared"],
  "apps/desktop": ["shared"],
  "apps/server": ["shared", "wiki-core", "life-views", "run-manager", "codex-bridge"],
  "packages/shared": [],
  "packages/wiki-core": ["shared"],
  "packages/life-views": ["shared", "wiki-core"],
  "packages/run-manager": ["shared"],
  "packages/codex-bridge": ["shared"],
};

function sourceFiles(directory: string): string[] {
  return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "test-support" ? [] : sourceFiles(relative);
    return /\.(?:tsx?|[cm]js)$/.test(relative) && !/\.(?:test|d)\.(?:tsx?|[cm]js)$/.test(relative) ? [relative] : [];
  });
}

const files = Object.keys(allowedPackages).flatMap((owner) => sourceFiles(`${owner}/src`));
const ownerOf = (file: string) => file.split("/").slice(0, 2).join("/");

function dependencies(file: string, runtimeOnly = false): string[] {
  let content = readFileSync(path.join(root, file), "utf8");
  if (runtimeOnly) content = ts.transpileModule(content, {
    fileName: file,
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports: string[] = [];
  function visit(node: ts.Node): void {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require") && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) imports.push(node.argument.literal.text);
    if (ts.isNewExpression(node) && node.expression.getText(source) === "URL" && node.arguments?.[0] && ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

function resolve(file: string, specifier: string): string | undefined {
  if (specifier.startsWith("@the-way-here/")) {
    const name = specifier.slice("@the-way-here/".length);
    return `packages/${name}/src/index.ts`;
  }
  if (!specifier.startsWith(".")) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  const stem = base.replace(/\.js$/, "");
  return [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.mjs`, `${stem}.cjs`, `${stem}/index.ts`, `${stem}/index.tsx`]
    .find((candidate) => existsSync(path.join(root, candidate)) && /\.(?:tsx?|[cm]js)$/.test(candidate));
}

const edges = new Map(files.map((file) => [file, dependencies(file)]));

describe("Studio dependency boundaries", () => {
  it("keeps packages behind their public contracts and the browser away from Node and backend code", () => {
    const violations: string[] = [];
    for (const [file, imports] of edges) for (const specifier of imports) {
      const owner = ownerOf(file);
      const target = resolve(file, specifier);
      if (specifier.startsWith("@the-way-here/") && !allowedPackages[owner]!.includes(specifier.slice("@the-way-here/".length))) violations.push(`${file} -> ${specifier}`);
      if (target && ownerOf(target) !== owner && !specifier.startsWith("@the-way-here/")) violations.push(`${file} bypasses a package entry: ${specifier}`);
      if ((owner === "apps/web" || owner === "packages/shared") && (isBuiltin(specifier) || specifier === "electron")) violations.push(`${file} uses a native API: ${specifier}`);
    }
    expect(violations).toEqual([]);
  });

  it("keeps shared frontend code below features and the application shell", () => {
    const violations: string[] = [];
    for (const [file, imports] of edges) {
      if (!file.startsWith("apps/web/src/")) continue;
      for (const specifier of imports) {
        const target = resolve(file, specifier);
        if (!target) continue;
        if (file.includes("/shared/") && /\/src\/(?:app|features)\//.test(target)) violations.push(`${file} -> ${target}`);
        if (file.includes("/features/") && target.includes("/src/app/")) violations.push(`${file} -> ${target}`);
      }
      if (file === "apps/web/src/api.ts" && imports.some((entry) => entry === "react")) violations.push("HTTP transport depends on React");
    }
    expect(violations).toEqual([]);
  });

  it("keeps domain modules independent of server orchestration and concrete agent adapters", () => {
    const violations: string[] = [];
    for (const [file, imports] of edges) for (const specifier of imports) {
      const target = resolve(file, specifier);
      if (!target) continue;
      if (file.startsWith("apps/server/src/modules/") && /\/src\/(?:runtime|routes|services)\//.test(target)) violations.push(`${file} -> ${target}`);
      if (file === "apps/server/src/runtime/run-coordinator.ts" && (target.includes("/modules/imports/") || /\/(?:registry|codex-runtime-adapter|pi-runtime-adapter)\.ts$/.test(target))) violations.push(`${file} -> ${target}`);
    }
    expect(violations).toEqual([]);
  });

  // Transpiling every source file is the slowest check here; a loaded CI runner needs
  // more than the default budget. The assertion itself stays strict: any cycle fails.
  it("has no runtime import cycles", { timeout: 30_000 }, () => {
    const graph = new Map(files.map((file) => [file, dependencies(file, true).flatMap((specifier) => {
      const target = resolve(file, specifier);
      return target && files.includes(target) ? [target] : [];
    })]));
    const visited = new Set<string>();
    const active: string[] = [];
    const cycles: string[] = [];
    function visit(file: string): void {
      const start = active.indexOf(file);
      if (start !== -1) { cycles.push([...active.slice(start), file].join(" -> ")); return; }
      if (visited.has(file)) return;
      active.push(file);
      for (const dependency of graph.get(file) || []) visit(dependency);
      active.pop();
      visited.add(file);
    }
    for (const file of files) visit(file);
    expect(cycles).toEqual([]);
  });

  it("keeps the private desktop runtime independent of the Web network and static host", () => {
    const reached = new Set<string>();
    function visit(file: string): void {
      if (reached.has(file)) return;
      reached.add(file);
      for (const specifier of edges.get(file) || []) {
        expect(specifier, file).not.toBe("@fastify/static");
        const target = resolve(file, specifier);
        if (target) visit(target);
      }
    }
    visit("apps/server/src/desktop.ts");
    expect(reached.has("apps/server/src/studio-application.ts")).toBe(true);
    expect(reached.has("apps/server/src/studio-server.ts")).toBe(false);
  });

  it("keeps read-only document rendering independent of editing and API writes", () => {
    const reached = new Set<string>();
    function visit(file: string): void {
      if (reached.has(file)) return;
      reached.add(file);
      for (const specifier of edges.get(file) || []) {
        const target = resolve(file, specifier);
        if (target) visit(target);
      }
    }
    visit("apps/web/src/shared/DocumentFrame.tsx");
    for (const file of ["api.ts", "shared/EditableDocument.tsx", "shared/MarkdownEditor.tsx"]) {
      expect(reached.has(`apps/web/src/${file}`), file).toBe(false);
    }
    expect(edges.get("apps/web/src/shared/document-model.ts")).toEqual([]);
  });

  it("has no orphan source files outside the application and worker entry graphs", () => {
    const reached = new Set<string>();
    function visit(file: string): void {
      if (reached.has(file)) return;
      reached.add(file);
      for (const specifier of edges.get(file) || []) {
        const target = resolve(file, specifier);
        if (target) visit(target);
      }
    }
    visit("apps/web/src/main.tsx");
    visit("apps/server/src/index.ts");
    visit("apps/server/src/desktop.ts");
    visit("apps/server/src/cli/search-wiki.ts");
    visit("apps/desktop/src/main.mjs");
    visit("apps/desktop/src/preload.cjs");
    expect(files.filter((file) => !reached.has(file))).toEqual([]);
  });
});
