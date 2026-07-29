import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = path.join(ROOT, ".env.local");

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("请在本机终端中运行此脚本，以便安全输入密钥。");
  process.exit(1);
}

function hiddenPrompt(label) {
  return new Promise((resolve, reject) => {
    let value = "";
    const stdin = process.stdin;
    process.stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
    };
    const onData = chunk => {
      for (const char of chunk) {
        if (char === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("已取消"));
          return;
        }
        if (char === "\r" || char === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value.trim());
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (char >= " ") value += char;
      }
    };
    stdin.on("data", onData);
  });
}

try {
  const key = await hiddenPrompt("请输入 DeepSeek API Key（输入内容不会显示）：");
  if (key.length < 16) throw new Error("密钥长度看起来不正确");
  const existing = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, "utf8").split(/\r?\n/) : [];
  const lines = existing.filter(line => !/^\s*DEEPSEEK_API_KEY\s*=/.test(line) && line.trim());
  lines.push(`DEEPSEEK_API_KEY=${key}`);
  if (!lines.some(line => /^\s*DEEPSEEK_MODEL\s*=/.test(line))) lines.push("DEEPSEEK_MODEL=deepseek-v4-flash");
  fs.writeFileSync(TARGET, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
  try { fs.chmodSync(TARGET, 0o600); } catch (_) {}
  console.log("密钥已安全写入本机配置文件，未显示密钥内容。");
} catch (error) {
  console.error(error.message || "保存失败");
  process.exit(1);
}
