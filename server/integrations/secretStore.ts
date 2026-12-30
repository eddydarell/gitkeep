import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const KEYCHAIN_SERVICE = "dev.gitkeep.integrations";

export interface SecretBackend {
  readonly kind: "keychain" | "file";
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** macOS Keychain through the built-in security tool; entries are scoped to this Mac user. */
export class KeychainBackend implements SecretBackend {
  readonly kind = "keychain" as const;

  constructor(private readonly service = KEYCHAIN_SERVICE) {}

  private async run(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync("/usr/bin/security", args, { timeout: 5000, maxBuffer: 256 * 1024 });
    return stdout;
  }

  async get(key: string): Promise<string | null> {
    try {
      const stdout = await this.run(["find-generic-password", "-a", key, "-s", this.service, "-w"]);
      return stdout.replace(/\r?\n$/, "");
    } catch (error) {
      const text = `${(error as { stderr?: string }).stderr ?? ""} ${(error as Error).message ?? ""}`;
      if (/could not be found|The specified item could not be found/i.test(text)) return null;
      throw error;
    }
  }

  async set(key: string, value: string): Promise<void> {
    await this.run(["add-generic-password", "-U", "-a", key, "-s", this.service, "-w", value]);
  }

  async delete(key: string): Promise<void> {
    try {
      await this.run(["delete-generic-password", "-a", key, "-s", this.service]);
    } catch (error) {
      const text = `${(error as { stderr?: string }).stderr ?? ""} ${(error as Error).message ?? ""}`;
      if (/could not be found|The specified item could not be found/i.test(text)) return;
      throw error;
    }
  }
}

/** Owner-only local file holding secrets as JSON; used when Keychain is unavailable and outside macOS. */
export class FileSecretBackend implements SecretBackend {
  readonly kind = "file" as const;
  private data: Record<string, string> | null = null;
  private writeQueue = Promise.resolve();

  constructor(private readonly file: string) {}

  private async load(): Promise<Record<string, string>> {
    if (this.data) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as unknown;
      this.data = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
        : {};
    } catch {
      this.data = {};
    }
    return this.data;
  }

  private async persist(): Promise<void> {
    const current = await this.load();
    const snapshot = JSON.stringify(current, null, 2);
    const temporary = `${this.file}.tmp`;
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      await writeFile(temporary, snapshot, { mode: 0o600 });
      await chmod(temporary, 0o600).catch(() => undefined);
      await rename(temporary, this.file);
    });
    await this.writeQueue;
  }

  async get(key: string): Promise<string | null> {
    return (await this.load())[key] ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    const current = await this.load();
    current[key] = value;
    await this.persist();
  }

  async delete(key: string): Promise<void> {
    const current = await this.load();
    if (!(key in current)) return;
    delete current[key];
    await this.persist();
  }
}

export interface SecretStoreOptions {
  /** Secrets file for non-macOS or as a fallback when Keychain is unavailable. */
  file?: string;
  /** Primary backend; null disables Keychain for tests or explicit local-file mode. */
  primary?: SecretBackend | null;
  platform?: NodeJS.Platform;
}

/**
 * Local secret storage: macOS Keychain when available, with an owner-only file fallback. Secrets are never sent to
 * any cloud service by this class and never written into gitkeep.json.
 */
export class SecretStore {
  private readonly fallback?: FileSecretBackend;
  private readonly primary: SecretBackend | null;

  constructor(options: SecretStoreOptions = {}) {
    const platform = options.platform ?? process.platform;
    this.fallback = new FileSecretBackend(options.file ?? join(homedir(), ".gitkeep", "integrations-secrets.json"));
    if (options.primary !== undefined) this.primary = options.primary;
    else if (platform === "darwin" && process.env.GITKEEP_NO_KEYCHAIN !== "1") this.primary = new KeychainBackend();
    else this.primary = null;
  }

  get storageKind(): "keychain" | "file" {
    return this.primary?.kind ?? "file";
  }

  async get(key: string): Promise<string | null> {
    if (this.primary) {
      try {
        const value = await this.primary.get(key);
        if (value !== null) return value;
      } catch {
        // Fall back to the owner-only file when Keychain cannot be used.
      }
    }
    return this.fallback?.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    if (this.primary) {
      try {
        await this.primary.set(key, value);
        return;
      } catch {
        // Fall back to the owner-only file when Keychain cannot be used.
      }
    }
    await this.fallback?.set(key, value);
  }

  async delete(key: string): Promise<void> {
    if (this.primary) {
      try { await this.primary.delete(key); } catch { /* Also clear any file fallback copy. */ }
    }
    await this.fallback?.delete(key);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown): Promise<void> {
    await this.set(key, JSON.stringify(value));
  }
}
