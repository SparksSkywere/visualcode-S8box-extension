// Installs the matching .NET SDK into the current user's standard folder.
import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { userSdkInstallDirectory } from "./lib/sdk";

export async function installUserSdk(channel: string): Promise<string> {
  const installDir = userSdkInstallDirectory();
  fs.mkdirSync(installDir, { recursive: true });
  const script = await downloadInstallScript();
  try {
    await runInstallScript(script, channel, installDir);
  } finally {
    fs.rmSync(script, { force: true });
  }
  return installDir;
}

async function downloadInstallScript(): Promise<string> {
  const windows = process.platform === "win32";
  const url = windows ? "https://dot.net/v1/dotnet-install.ps1" : "https://dot.net/v1/dotnet-install.sh";
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download the .NET install script (${response.status}).`);
  }
  const file = path.join(os.tmpdir(), windows ? "s8box-dotnet-install.ps1" : "s8box-dotnet-install.sh");
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

function runInstallScript(script: string, channel: string, installDir: string): Promise<void> {
  const windows = process.platform === "win32";
  const command = windows ? "powershell" : "bash";
  const args = windows
    ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Channel", channel, "-InstallDir", installDir, "-NoPath"]
    : [script, "--channel", channel, "--install-dir", installDir, "--no-path"];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(stderr.trim() || `The .NET SDK install exited with code ${code}.`));
    });
  });
}
