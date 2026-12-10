// API（予約メール連携）のテストを実行する。TypeScriptを一時的にまとめてから node の標準テストランナーで実行。
import { build } from "rolldown";
import { spawnSync } from "node:child_process";

await build({
  input: "api/_test/mail.test.ts",
  platform: "node",
  logLevel: "warn",
  resolve: { extensionAlias: { ".js": [".ts", ".js"] } },
  output: { dir: ".test-build", format: "esm" },
});
const r = spawnSync(process.execPath, ["--test", ".test-build/mail.test.js"], { stdio: "inherit" });
process.exit(r.status ?? 1);
