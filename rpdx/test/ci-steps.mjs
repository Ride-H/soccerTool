// CI の設定（.github/workflows/ci.yml）を読む部品。依存なしの行読みで、字下げは 2 つずつの形だけを読む。
// 読むのは、1 行に書いた値だけ（run: | の中は別）。次の行へ続く値と、steps: より後ろの項目は読めないので、plainOf で「無いこと」を確かめる。
import assert from "node:assert/strict";

const KEY = /^([^\s#][^:]*):(?:\s+(.*))?$/;
const linesOf = (yml) => yml.split(/\r?\n/);
const jobBody = (yml, job) => {
  const lines = linesOf(yml);
  const start = lines.findIndex((l) => l === `  ${job}:`);
  assert.ok(start >= 0, `${job} ジョブが無い`);
  let end = lines.findIndex((l, i) => i > start && /^ {2}[^\s#]/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end);
};

// ジョブの手順を、上から順に { name, run, text } で取り出す
export const stepsOf = (yml, job) => {
  const steps = [];
  for (const l of jobBody(yml, job)) {
    if (/^ {6}- /.test(l)) steps.push([l]);
    else if (steps.length && (/^ {8}/.test(l) || l.trim() === "")) steps.at(-1).push(l);
    else if (steps.length && /^ {6}#/.test(l)) continue;
  }
  return steps.map((ls) => {
    const text = ls.join("\n");
    const name = (text.match(/^\s*-?\s*name:\s*(.+)$/m) || [])[1] || "";
    const runOne = text.match(/^\s*-?\s*run:[ \t]+([^|\s].*)$/m);
    const runBlock = text.match(/^\s*-?\s*run:[ \t]*\|[ \t]*\n((?: {10,}.*\n?|[ \t]*\n)*)/m); // 空の行の下も読む
    const run = runOne ? runOne[1].trim() : runBlock ? runBlock[1].split("\n").map((s) => s.trim()).filter(Boolean).join("\n") : "";
    return { name: name.trim(), run, text };
  });
};

// ジョブの番号の一覧（字下げ 2 の注釈の行は数えない）
export const jobsOf = (yml) => {
  const lines = linesOf(yml), start = lines.indexOf("jobs:");
  assert.ok(start >= 0, "jobs: が無い");
  const out = [];
  for (const l of lines.slice(start + 1)) {
    if (/^[^\s#]/.test(l)) break;
    const m = /^ {2}(\S.*)$/.exec(l);
    if (m && !m[1].startsWith("#")) out.push(m[1].replace(/:\s*$/, ""));
  }
  return out;
};

// ジョブの頭（steps: より前）の { 項目: 右側の字 }
export const headOf = (yml, job) => {
  const out = {};
  for (const l of jobBody(yml, job)) {
    const m = /^ {4}\S/.test(l) && KEY.exec(l.slice(4));
    if (!m) continue;
    if (m[1] === "steps") break;
    out[m[1]] = (m[2] ?? "").trim();
  }
  return out;
};

// 手順に在る項目の名前（上から順に）
export const keysOf = (step) => step.text.split("\n")
  .map((l, i) => (i === 0 ? l.slice(8) : /^ {8}\S/.test(l) ? l.slice(8) : ""))
  .filter((l) => l && !l.startsWith("#")).map((l) => (KEY.exec(l) || [, l])[1]);

// 一番上の項目の名前（上から順に）
export const topOf = (yml) => linesOf(yml).filter((l) => /^[^\s#]/.test(l)).map((l) => (KEY.exec(l) || [, l])[1]);

// 上の読み方では見えない行を並べる: 1 行で終わらない値の続きと、ジョブの steps: より後ろの項目
export const plainOf = (yml) => {
  const bad = [];
  let block = -1, one = -1, after = false; // block = run: | の字下げ・one = 1 行の値を持つ項目の字下げ・after = steps: のあと
  for (const l of linesOf(yml)) {
    if (!l.trim()) continue;
    const at = l.search(/\S/);
    if (block >= 0) { if (at > block) continue; block = -1; }
    if (l[at] === "#") continue;
    if (one >= 0 && at > one) bad.push(l);
    if (at <= 2) after = false;
    if (at === 4) { if (after) bad.push(l); if (/^ {4}steps:/.test(l)) after = true; }
    const m = /^(\s*(?:- )?)[^\s#][^:]*:(?:\s+(.*))?$/.exec(l), v = (m?.[2] ?? "").replace(/^#.*/, "");
    one = -1;
    if (/^\s*(?:- )?run:\s*\|\s*$/.test(l)) block = m[1].length; // 中を読み飛ばすのは run: | だけ（name: >- などは、次の行を出す）
    else if (m && v) one = m[1].length;
  }
  return bad;
};
