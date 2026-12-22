/* =========================================================================
   RPDX.VERSION — ツールのバージョン（単一の真実源）
   ---------------------------------------------------------------------------
   main へのリリースごとにここを更新し、Git タグ（v<major.minor.patch>）・
   GitHub Release と一致させる。UI（ローディング画面・試合情報フッタ）に表示する。
   ========================================================================= */
(() => {
  // 計算層の最初のファイルなので、ここで Object.hasOwn を用意する（画面と計算役が同じ core を読む）。
  // 無い古い環境（Safari 15.4 より前）でだけ、同じ働きの関数を足す。ある環境では何もしない
  if (typeof Object.hasOwn !== "function") {
    Object.defineProperty(Object, "hasOwn", {
      value: function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); },
      writable: true, enumerable: false, configurable: true,
    });
  }
  const R = (globalThis.RPDX ??= {});
  R.VERSION = "1.4.1";
})();
