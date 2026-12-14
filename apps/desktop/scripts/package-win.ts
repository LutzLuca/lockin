import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Schema } from "effect";

const PackageVersionSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
  }),
);
const decodePackageVersion = Schema.decodeUnknownSync(PackageVersionSchema);

const ALLOWED_EXTERNAL_PREFIXES = ["node:"] as const;
const ALLOWED_EXTERNAL_EXACT = new Set(["electron"]);

function isAllowedExternalSpecifier(specifier: string): boolean {
  if (ALLOWED_EXTERNAL_EXACT.has(specifier)) return true;
  if (specifier.startsWith(".") || specifier.startsWith("/")) return true;
  return ALLOWED_EXTERNAL_PREFIXES.some((prefix) => specifier.startsWith(prefix));
}

function collectExternalSpecifiers(source: string): string[] {
  const found = new Set<string>();
  const importPattern = /^\s*(?:import|export)\s+[^;\n]*?\sfrom\s+["']([^"']+)["']/gm;
  for (const match of source.matchAll(importPattern)) {
    const spec = match[1];
    if (spec) found.add(spec);
  }
  const bareImportPattern = /^\s*import\s+["']([^"']+)["']/gm;
  for (const match of source.matchAll(bareImportPattern)) {
    const spec = match[1];
    if (spec) found.add(spec);
  }
  const requirePattern = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(requirePattern)) {
    const spec = match[1];
    if (spec) found.add(spec);
  }
  return [...found].toSorted();
}

async function assertFileExists(filePath: string): Promise<void> {
  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) {
    throw new Error(`Expected build artifact missing: ${filePath}. Run "pnpm build" first.`);
  }
}

async function assertSelfContainedBundle(outDir: string): Promise<void> {
  const mainEntry = join(outDir, "main", "index.js");
  const preloadEntry = join(outDir, "preload", "index.cjs");
  const rendererEntry = join(outDir, "renderer", "index.html");
  await Promise.all([
    assertFileExists(mainEntry),
    assertFileExists(preloadEntry),
    assertFileExists(rendererEntry),
  ]);

  const [mainSource, preloadSource] = await Promise.all([
    readFile(mainEntry, "utf8"),
    readFile(preloadEntry, "utf8"),
  ]);

  const disallowedMain = collectExternalSpecifiers(mainSource).filter(
    (spec) => !isAllowedExternalSpecifier(spec),
  );
  if (disallowedMain.length > 0) {
    throw new Error(
      `Main bundle is not self-contained; unexpected external imports: ${disallowedMain.join(", ")}`,
    );
  }

  const disallowedPreload = collectExternalSpecifiers(preloadSource).filter(
    (spec) => !isAllowedExternalSpecifier(spec),
  );
  if (disallowedPreload.length > 0) {
    throw new Error(
      `Preload bundle is not self-contained; unexpected external requires: ${disallowedPreload.join(", ")}`,
    );
  }
}

async function main(): Promise<void> {
  const desktopDir = resolve(import.meta.dirname, "..");
  const outDir = join(desktopDir, "out");
  const resourcesDir = join(desktopDir, "resources");
  const distDir = join(desktopDir, "dist");
  const stageDir = join(distDir, "stage");
  const releaseDir = join(distDir, "release");
  const builderConfigPath = join(distDir, "electron-builder.json");

  await assertSelfContainedBundle(outDir);
  await assertFileExists(join(resourcesDir, "icon.ico"));

  const desktopPkg = decodePackageVersion(await readFile(join(desktopDir, "package.json"), "utf8"));
  const electronPkg = decodePackageVersion(
    await readFile(join(desktopDir, "node_modules", "electron", "package.json"), "utf8"),
  );

  await rm(stageDir, { recursive: true, force: true });
  await rm(releaseDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  await mkdir(releaseDir, { recursive: true });

  await cp(outDir, join(stageDir, "out"), { recursive: true });

  const stagedManifest = {
    name: "lockin",
    productName: "Lockin",
    version: desktopPkg.version,
    author: "LutzLuca",
    description:
      "Local-first desktop launcher and live tracker for Pokemon Nuzlocke and Soul Link runs.",
    type: "module",
    main: "./out/main/index.js",
  };
  await writeFile(
    join(stageDir, "package.json"),
    `${JSON.stringify(stagedManifest, null, 2)}\n`,
    "utf8",
  );

  const builderConfig = {
    appId: "io.github.lutzluca.lockin",
    productName: "Lockin",
    electronVersion: electronPkg.version,
    asar: true,
    npmRebuild: false,
    nodeGypRebuild: false,
    directories: {
      output: releaseDir,
      buildResources: resourcesDir,
    },
    files: ["out/**/*", "package.json", "!node_modules/**"],
    win: {
      icon: join(resourcesDir, "icon.ico"),
      target: [{ target: "nsis", arch: ["x64"] }],
      signAndEditExecutable: true,
    },
    nsis: {
      oneClick: true,
      perMachine: false,
      deleteAppDataOnUninstall: false,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: "Lockin",
    },
    artifactName: "Lockin-Setup-${version}-x64.${ext}",
    publish: null,
  };
  await writeFile(builderConfigPath, `${JSON.stringify(builderConfig, null, 2)}\n`, "utf8");

  const builderCli = join(desktopDir, "node_modules", "electron-builder", "cli.js");
  await assertFileExists(builderCli);

  process.stdout.write(
    `Packaging Lockin v${desktopPkg.version} (Electron ${electronPkg.version})...\n`,
  );
  const result = spawnSync(
    process.execPath,
    [builderCli, "--win", "--x64", "--config", builderConfigPath, "--publish", "never"],
    {
      cwd: stageDir,
      stdio: "inherit",
      env: {
        ...process.env,
        CSC_IDENTITY_AUTO_DISCOVERY: "false",
      },
    },
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`electron-builder exited with code ${result.status ?? "unknown"}.`);
  }

  const installerFileName = `Lockin-Setup-${desktopPkg.version}-x64.exe`;
  const installerPath = join(releaseDir, installerFileName);
  await assertFileExists(installerPath);

  const installerBytes = await readFile(installerPath);
  const sha256 = createHash("sha256").update(installerBytes).digest("hex");
  const checksumPath = join(releaseDir, "SHA256SUMS.txt");
  await writeFile(checksumPath, `${sha256}  ${installerFileName}\n`, "utf8");

  process.stdout.write(`\nBuilt installer: ${installerPath}\n`);
  process.stdout.write(`SHA-256:         ${sha256}\n`);
  process.stdout.write(`Checksums file:  ${checksumPath}\n`);
}

await main();
