// All settings come from environment variables. Secrets never have defaults.
export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    dataFile: env.DATA_FILE || null,
    personHashSecret: env.PERSON_HASH_SECRET || null,
    linq: {
      apiKey: env.LINQ_API_KEY || null,
      webhookSecret: env.LINQ_WEBHOOK_SECRET || null,
      phone: env.LINQ_PHONE_E164 || null,
      baseUrl: (env.LINQ_BASE_URL || 'https://api.linqapp.com/api/partner/v3').replace(/\/+$/, ''),
    },
    nebius: {
      apiKey: env.NEBIUS_API_KEY || null,
      baseUrl: (env.NEBIUS_BASE_URL || 'https://api.tokenfactory.nebius.com/v1').replace(/\/+$/, ''),
      model: env.NEBIUS_MODEL_ID || null,
      timeoutMs: Number(env.NEBIUS_TIMEOUT_MS || 8000),
    },
    ms: {
      ingestKey: env.MS_INGEST_KEY || null,
      projectId: env.MS_PROJECT_ID || null,
      ingestUrl: env.MS_INGEST_URL || 'https://app.merryshipmas.com/api/v1/public/users',
    },
  };
}
