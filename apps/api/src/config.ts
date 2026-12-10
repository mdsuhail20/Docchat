import { z } from "zod";

/** A setting where a missing or empty value means "use the default". */
const orDefault = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((value) => value || fallback);

const schema = z.object({
  // Required on purpose: with no fallback, the API can never silently connect
  // to whatever Postgres happens to be running on the machine.
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL"),
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // The browser-facing origin of the web app. State-changing requests that
  // carry a different Origin header are rejected.
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  // Key for the model that writes answers. Without it the app still runs and
  // documents can be uploaded, but asking a question returns a clear error.
  LLM_API_KEY: z.string().default(""),
  LLM_MODEL: orDefault("gemini-3.8-flash"),
  // Rewrites follow-up questions, and stands in when the main model is busy.
  LLM_FAST_MODEL: orDefault("gemini-3.5-flash-lite"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return parsed.data;
}
