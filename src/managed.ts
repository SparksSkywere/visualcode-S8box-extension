import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// sbox/bin/managed from the setting, then FACEPUNCH_ENGINE, SBOX_MANAGED, or SBOX, then a Steam install.
export function resolveManagedDirectory(configured: string): string | undefined {
  const trimmed = configured.trim();
  if (trimmed && fs.existsSync(trimmed)) {
    return trimmed;
  }

  const programFilesX86 = process.env["ProgramFiles(x86)"];
  const engine = process.env.FACEPUNCH_ENGINE;
  const guesses = [
    process.env.SBOX_MANAGED,
    engine ? path.join(engine, "bin", "managed") : undefined,
    process.env.SBOX ? path.join(process.env.SBOX, "bin", "managed") : undefined,
    path.join(os.homedir(), "sbox", "bin", "managed"),
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "sbox", "bin", "managed") : undefined,
    programFilesX86 ? path.join(programFilesX86, "Steam", "steamapps", "common", "sbox", "bin", "managed") : undefined,
  ];

  for (const guess of guesses) {
    if (guess && fs.existsSync(guess)) {
      return guess;
    }
  }
  return undefined;
}
