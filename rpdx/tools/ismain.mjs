// 道具が、直接起動されたのか、ほかのファイルから読み込まれたのかの見分け（#262）
//   使い方: if (isMain(import.meta.url)) { … }
// 打った字のまま比べない。リンクのパスや、空白・日本語の入った場所から起動すると字が合わず、
// 何も動かさずに終了 0（合格）で終わってしまう。2 つとも、実体のパスに直してから比べる。
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const isMain = (url, argv1 = process.argv[1]) => {
  if (!argv1) return false;
  try { return realpathSync(argv1) === realpathSync(fileURLToPath(url)); } catch { return false; }
};
