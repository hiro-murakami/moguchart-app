# リポジトリ運用ルール（AIエージェント向け）

## 言語
- すべての回答とコードの解説は自然な日本語で行う（技術用語はそのまま可）。

## 新バージョンリリース手順（GitHub Release を忘れない）
新バージョンをリリースする際は、以下の手順をすべて漏れなく実施すること。

1. ルートの `package.json` の `version` を更新する。
2. `pnpm run sync-version` を実行し、`packages/functions/src/types/shared.ts` と `docs/openapi.yaml` にバージョンを同期する。
3. `docs/release-notes.md` の先頭に `## vX.Y.Z` 見出しでリリースノートを追加する。
4. 変更をコミットし、タグ `vX.Y.Z` を作成する。
   - コミット例: `chore(release): update version to X.Y.Z and update release notes`
   - タグ例: `git tag vX.Y.Z`
5. ブランチと**タグの両方**をリモートへプッシュする（例: `git push origin develop main --tags`）。
6. タグ `v*` のプッシュにより `.github/workflows/release.yml` が自動実行され、`docs/release-notes.md` の該当セクションを本文として **GitHub Release** が作成されることを確認する。
   - 何らかの理由で自動作成されなかった場合は、GitHub Actions の `GitHub Release` ワークフローを手動実行（`workflow_dispatch`）するか、`gh release create vX.Y.Z` で作成すること。
