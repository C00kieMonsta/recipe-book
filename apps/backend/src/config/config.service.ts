import { Injectable } from "@nestjs/common";
import { z } from "zod";

// A deploy can write "VAR=" for a parameter that does not exist yet; read that as absent.
const optionalString = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().min(1).optional());
const optionalUrl = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().url().optional());

// The deploy writes NODE_ENV=production into .env; that is the only stage marker the app has.
export const PRODUCTION_OPENAI_KEY_PARAMETER = "/la-table-amelie/production/OPENAI_API_KEY";
export const DEFAULT_OPENAI_MODEL = "gpt-5.6-terra";

const schema = z.object({
  PORT: z.coerce.number().default(3001),
  AWS_REGION: z.string().default("eu-west-1"),
  INGREDIENTS_TABLE: z.string().min(1),
  RECIPES_TABLE: z.string().min(1),
  SETTINGS_TABLE: z.string().min(1),
  EVENTS_TABLE: z.string().min(1),
  GROCERY_LISTS_TABLE: z.string().min(1),
  CLIENTS_TABLE: optionalString,
  LEDGER_TABLE: optionalString,
  STOCK_TABLE: optionalString,
  DDB_ENDPOINT: optionalUrl,
  S3_BUCKET: z.string().min(1),
  ADMIN_CREDENTIALS: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  API_KEYS: z.preprocess(
    (value) => typeof value === "string" && value.trim() ? JSON.parse(value) : [],
    z.array(z.object({
      name: z.string().min(1),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      access: z.enum(["read", "write"]),
    }).strict()),
  ),
  NODE_ENV: optionalString,
  OPENAI_API_KEY: optionalString,
  OPENAI_API_KEY_PARAMETER: optionalString,
  OPENAI_MODEL: optionalString,
});

export type Env = z.infer<typeof schema>;

export type Tables = {
  ingredients: string;
  recipes: string;
  settings: string;
  events: string;
  groceryLists: string;
  clients?: string;
  ledger?: string;
  stock?: string;
};

@Injectable()
export class ConfigService {
  private readonly env: Env;

  constructor() {
    const parsed = schema.parse(process.env);
    this.env = {
      ...parsed,
      OPENAI_API_KEY_PARAMETER:
        parsed.OPENAI_API_KEY_PARAMETER ?? (parsed.NODE_ENV === "production" ? PRODUCTION_OPENAI_KEY_PARAMETER : undefined),
      OPENAI_MODEL: parsed.OPENAI_MODEL ?? DEFAULT_OPENAI_MODEL,
    };
  }

  get<K extends keyof Env>(key: K): Env[K] {
    return this.env[key];
  }

  get tables(): Tables {
    return {
      ingredients: this.env.INGREDIENTS_TABLE,
      recipes: this.env.RECIPES_TABLE,
      settings: this.env.SETTINGS_TABLE,
      events: this.env.EVENTS_TABLE,
      groceryLists: this.env.GROCERY_LISTS_TABLE,
      clients: this.env.CLIENTS_TABLE,
      ledger: this.env.LEDGER_TABLE,
      stock: this.env.STOCK_TABLE,
    };
  }
}
