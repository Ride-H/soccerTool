// README の一覧が、置いてあるファイルと収録試合に合っているか（#254。一覧は、だれも気づかずに古くなるため）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MATCHES } from "./load.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readme = readFileSync(join(root, "README.md"), "utf8");
const section = (head) => readme.split(/^## /m).find((s) => s.startsWith(head)) || "";

// 「構成」の枠から、1 つのフォルダの名前を読む。かっこの中は説明なので消す。拡張子の無い名前は .mjs と読む
const listed = (dir) => {
  const box = (section("構成\n").match(/```\n([\s\S]*?)```/) || ["", ""])[1];
  const rows = [];
  let on = false;
  for (const l of box.split("\n")) {
    if (/^\S/.test(l)) on = l.startsWith(`${dir}/ `);
    if (on) rows.push(l.replace(/^\S+/, ""));
  }
  return rows.join(" ").replace(/（[^）]*）|\([^)]*\)/g, "").split("/")
    .map((s) => s.trim()).filter(Boolean).map((n) => (/\.[a-z]+$/.test(n) ? n : `${n}.mjs`));
};
const same = (where, inReadme, real, fix) => {
  assert.ok(inReadme.length > 0, `${where}: README から名前を 1 つも読み取れない — ${fix}`);
  const missing = real.filter((n) => !inReadme.includes(n));
  const extra = inReadme.filter((n, i) => !real.includes(n) || inReadme.indexOf(n) !== i);
  assert.ok(!missing.length && !extra.length,
    `${where}: README に足りない = ${missing.join("・") || "無し"} / 余る = ${extra.join("・") || "無し"} — ${fix}`);
};

for (const dir of ["rpdx/src", "rpdx/app", "rpdx/spec", "rpdx/tools", "docs"])
  test(`#254 README の「構成」が ${dir} のファイルと 1 つずつ合う`, () => {
    const real = readdirSync(join(root, dir)).filter((f) => !f.startsWith(".") && /\.(mjs|css|html|sh|md)$/.test(f));
    same(dir, listed(dir), real, "README の「構成」を直す");
  });

test("#254 README の収録済みの表に、収録試合の ID が全部在る", () => {
  const ids = [...section("別の試合で使う").matchAll(/^\| `([^`]+)`/gm)].map((m) => m[1]);
  same("収録済みの表", ids, Object.keys(MATCHES), "README の「別の試合で使う」の表を直す");
});
