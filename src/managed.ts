import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** Best-effort location of `sbox/bin/managed`. */
export function resolveManagedDirectory(configured: string): string | undefined {
  const trimmed = configured.trim();
  if (trimmed && fs.existsSync(trimmed)) {
    return trimmed;
  }

  const programFilesX86 = process.env["ProgramFiles(x86)"];
  const guesses = [
    process.env.SBOX_MANAGED,
    process.env.SBOX ? path.join(process.env.SBOX, "bin", "managed") : undefined,
    path.join(os.homedir(), "sbox", "bin", "managed"),
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "sbox", "bin", "managed") : undefined,
    programFilesX86 ? path.join(programFilesX86, "Steam", "steamapps", "common", "sbox", "bin", "managed") : undefined,
    "C:\\Program Files (x86)\\Steam\\steamapps\\common\\sbox\\bin\\managed",
  ];

  for (const guess of guesses) {
    if (guess && fs.existsSync(guess)) {
      return guess;
    }
  }
  return undefined;
}
