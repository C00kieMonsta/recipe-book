import { Injectable, type LoggerService } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { inspect } from "node:util";

export type BackendLogLevel = "info" | "warn" | "error";
export interface BackendLogEntry {
  timestamp: string;
  level: BackendLogLevel;
  message: string;
  requestId?: string;
}

const MAX_BYTES = 2 * 1024 * 1024;
const KEEP_FILES = 3;
const KEEP_ENTRIES = 2000;
const output = {
  info: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

// Never persist credentials, signed URL parameters or document contents.
export function redactLog(message: string): string {
  return message
    .replace(/Bearer\s+[^\s"']+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[a-zA-Z0-9_-]+/g, "[REDACTED]")
    .replace(
      /((?:["']?)(?:password|authorization|api[_-]?key|secret|token|credential)(?:["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}]+)/gi,
      "$1[REDACTED]",
    )
    .replace(/\b(?:https?:\/\/)[^\s"'<>]+/gi, (url) => url.split("?")[0])
    .replace(/data:[^;\s]+;base64,[a-zA-Z0-9+/=]+/g, "[DOCUMENT REDACTED]")
    .slice(0, 16000);
}

@Injectable()
export class BackendLogsService implements LoggerService {
  readonly context = new AsyncLocalStorage<{ requestId: string }>();
  private readonly directory = resolve(
    process.env.BACKEND_LOG_DIR || join(process.cwd(), "logs"),
  );
  private readonly file = join(this.directory, "backend.jsonl");
  private pending = Promise.resolve();
  private memory: BackendLogEntry[] = [];
  private persistenceError: string | undefined;

  async onModuleDestroy(): Promise<void> {
    await this.pending;
  }

  captureConsole(): void {
    console.log = (...args: unknown[]) => this.log(...args);
    console.info = (...args: unknown[]) => this.log(...args);
    console.warn = (...args: unknown[]) => this.warn(...args);
    console.error = (...args: unknown[]) => this.error(...args);
  }

  log(...args: unknown[]): void {
    this.write("info", args);
  }
  warn(...args: unknown[]): void {
    this.write("warn", args);
  }
  error(...args: unknown[]): void {
    this.write("error", args);
  }
  debug(...args: unknown[]): void {
    this.write("info", args);
  }
  verbose(...args: unknown[]): void {
    this.write("info", args);
  }
  fatal(...args: unknown[]): void {
    this.write("error", args);
  }

  private write(level: BackendLogLevel, args: unknown[]): void {
    const message = redactLog(
      args
        .map((value) =>
          typeof value === "string"
            ? value
            : inspect(value, { depth: 4, breakLength: Infinity }),
        )
        .join(" "),
    );
    const entry: BackendLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...this.context.getStore(),
    };
    this.memory.push(entry);
    if (this.memory.length > KEEP_ENTRIES) this.memory.shift();
    const line = JSON.stringify(entry);
    output[level](line);
    this.pending = this.pending
      .then(async () => {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const size = await stat(this.file).then(
          (s) => s.size,
          (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return 0;
            throw error;
          },
        );
        if (size + Buffer.byteLength(line) > MAX_BYTES) {
          await unlink(`${this.file}.${KEEP_FILES}`).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code !== "ENOENT") throw error;
            },
          );
          for (let i = KEEP_FILES - 1; i >= 0; i--) {
            await rename(
              i === 0 ? this.file : `${this.file}.${i}`,
              `${this.file}.${i + 1}`,
            ).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== "ENOENT") throw error;
            });
          }
        }
        await appendFile(this.file, `${line}\n`, { mode: 0o600 });
        this.persistenceError = undefined;
      })
      .catch(() => {
        this.persistenceError =
          "Écriture des journaux impossible. Seuls les journaux en mémoire sont disponibles.";
        output.error(this.persistenceError);
      });
  }

  async list(
    level?: BackendLogLevel,
    query = "",
    limit = 200,
  ): Promise<{ entries: BackendLogEntry[]; persistenceError?: string }> {
    await this.pending;
    const entries: BackendLogEntry[] = [];
    for (let i = KEEP_FILES; i >= 0; i--) {
      const content = await readFile(
        i ? `${this.file}.${i}` : this.file,
        "utf8",
      ).catch(() => "");
      for (const line of content.split("\n")) {
        try {
          const entry = JSON.parse(line) as BackendLogEntry;
          if (
            typeof entry.timestamp === "string" &&
            typeof entry.message === "string" &&
            ["info", "warn", "error"].includes(entry.level)
          )
            entries.push(entry);
        } catch {
          /* Ignore an incomplete line left by a process interruption. */
        }
      }
    }
    const source =
      this.persistenceError || entries.length === 0 ? this.memory : entries;
    const needle = query.toLocaleLowerCase("fr");
    return {
      entries: source
        .filter(
          (entry) =>
            (!level || entry.level === level) &&
            (!needle ||
              `${entry.message} ${entry.requestId ?? ""}`
                .toLocaleLowerCase("fr")
                .includes(needle)),
        )
        .slice(-limit)
        .reverse(),
      ...(this.persistenceError
        ? { persistenceError: this.persistenceError }
        : {}),
    };
  }
}
