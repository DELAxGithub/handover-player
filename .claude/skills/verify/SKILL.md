---
name: verify
description: Handover Player の変更が実際に動くかを、本番ビルドと実ブラウザで確かめる。src/ や public/ を変えた後、「動作確認して」「verify」と言われたとき、完了報告・commit・push の前に使う。本番の Supabase には接続しない。
---

# Verify

リポのルートで、次の3つを並列に実行する。

```sh
node .claude/skills/verify/verify.mjs
node --test src/utils/*.test.js
npm run lint
```

`node_modules` がなければ先に `npm ci`。Google Chrome が必要。鍵や `.env` は不要。

## 合格条件

- `verify.mjs` が `ALL PASS`、単体テストの失敗が 0。
- lint は main に元からエラーがある（2026-12-24 時点で 21 errors）。変更前より増えていなければよい。
- `test-results/verify/` のスクリーンショットのうち、変更に関係する画面を開いて見る。見た目の崩れは PASS でも起こる。

## 変更した動作が確認項目にないとき

ALL PASS は、その変更が動く証拠にならない。`verify.mjs` に `step` を1つ足す。バグ修正なら、修正前のコードで FAIL することも確かめる。

アプリが新しい種類のクエリを使うと、偽の Supabase が `unsupported` を返して `no-hidden-errors` が FAIL する。`fakeSupabase` に対応を足す。

## FAIL したとき

先にアプリ側を疑い、原因を直して全体を再実行する。確認項目を緩めたり消したりして通さない。仕様を意図して変えた場合だけ項目を更新し、報告に書く。

## 確認できないもの

該当する変更なら「未確認」と報告する。

- 実際の Dropbox リンクの再生
- 本物の Supabase の権限（RLS）とスキーマ、在席表示
- iOS Safari
- アプリが捕まえて `console.error` に出すだけのエラー（`no-hidden-errors` が見るのは未捕捉の例外と未対応クエリ）
- Premiere / Resolve への読み込み（書き出したファイルの中身だけを見ている）

`npm run dev` に本物の環境変数を渡すと、ローカルでも本番 DB に書き込む。`docs/verify/first-user-qa-20261029/verify-all.sh` と `verify-final.sh` は本番に書き込み、行を削除する。どちらもユーザーの明示的な指示なしに使わない。
