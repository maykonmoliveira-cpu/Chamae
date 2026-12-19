import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const encoder = new TextEncoder();

async function hashBucket(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function validCPF(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  const digit = (base: string, factor: number) => {
    let sum = 0;
    for (const char of base) sum += Number(char) * factor--;
    const result = (sum * 10) % 11;
    return result === 10 ? 0 : result;
  };
  return digit(value.slice(0, 9), 10) === Number(value[9]) &&
    digit(value.slice(0, 10), 11) === Number(value[10]);
}

async function rateLimit(
  url: string,
  serviceKey: string,
  bucketHash: string,
  maxAttempts: number,
  failed = false,
  success = false,
) {
  const response = await fetch(`${url}/rest/v1/rpc/chamae_cpf_login_rate_limit`, {
    method: "POST",
    headers: {
      "apikey": serviceKey,
      "Authorization": `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_bucket_hash: bucketHash,
      p_max_attempts: maxAttempts,
      p_failed: failed,
      p_success: success,
    }),
  });
  if (!response.ok) throw new Error("Falha no controle de tentativas.");
  return await response.json();
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Método não permitido." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    console.error("Configuração interna ausente para autenticação CPF.");
    return json(500, { error: "Não foi possível realizar o login agora." });
  }

  const publicKey = request.headers.get("apikey");
  if (!publicKey) return json(401, { error: "Não foi possível realizar o login." });

  let body: { cpf?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Dados de acesso inválidos." });
  }

  const cpf = String(body.cpf ?? "").replace(/\D/g, "");
  const password = typeof body.password === "string" ? body.password : "";
  if (!validCPF(cpf) || password.length < 6 || password.length > 128) {
    return json(401, { error: "CPF ou senha inválidos." });
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const clientIp = request.headers.get("cf-connecting-ip") ||
    forwarded ||
    request.headers.get("x-real-ip") ||
    "unknown";

  const cpfBucket = await hashBucket(`cpf:${cpf}`, serviceKey);
  const ipBucket = await hashBucket(`ip:${clientIp}`, serviceKey);

  try {
    const [cpfLimit, ipLimit] = await Promise.all([
      rateLimit(supabaseUrl, serviceKey, cpfBucket, 5),
      rateLimit(supabaseUrl, serviceKey, ipBucket, 30),
    ]);
    if (!cpfLimit.allowed || !ipLimit.allowed) {
      return json(429, { error: "CPF ou senha inválidos. Aguarde 15 minutos antes de tentar novamente." });
    }

    const profileResponse = await fetch(
      `${supabaseUrl}/rest/v1/profiles?select=id&cpf=eq.${encodeURIComponent(cpf)}&limit=2`,
      {
        headers: {
          "apikey": serviceKey,
          "Authorization": `Bearer ${serviceKey}`,
          "Accept": "application/json",
        },
      },
    );
    if (!profileResponse.ok) throw new Error("Falha ao consultar o perfil.");
    const profiles = await profileResponse.json();

    let authResponse: Response | null = null;
    if (Array.isArray(profiles) && profiles.length === 1 && profiles[0]?.id) {
      const userResponse = await fetch(
        `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(profiles[0].id)}`,
        {
          headers: {
            "apikey": serviceKey,
            "Authorization": `Bearer ${serviceKey}`,
          },
        },
      );
      if (userResponse.ok) {
        const userPayload = await userResponse.json();
        const email = userPayload?.user?.email || userPayload?.email;
        if (typeof email === "string" && email) {
          authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
            method: "POST",
            headers: {
              "apikey": publicKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ email, password }),
          });
        }
      }
    }

    if (!authResponse?.ok) {
      await Promise.all([
        rateLimit(supabaseUrl, serviceKey, cpfBucket, 5, true, false),
        rateLimit(supabaseUrl, serviceKey, ipBucket, 30, true, false),
      ]);
      return json(401, { error: "CPF ou senha inválidos." });
    }

    const session = await authResponse.json();
    if (!session?.access_token || !session?.refresh_token) {
      await Promise.all([
        rateLimit(supabaseUrl, serviceKey, cpfBucket, 5, true, false),
        rateLimit(supabaseUrl, serviceKey, ipBucket, 30, true, false),
      ]);
      return json(401, { error: "CPF ou senha inválidos." });
    }

    await Promise.all([
      rateLimit(supabaseUrl, serviceKey, cpfBucket, 5, false, true),
      rateLimit(supabaseUrl, serviceKey, ipBucket, 30, false, true),
    ]);

    return json(200, {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      token_type: session.token_type,
      expires_in: session.expires_in,
      expires_at: session.expires_at,
      user: session.user,
    });
  } catch (error) {
    console.error("Falha no login CPF:", error);
    return json(500, { error: "Não foi possível realizar o login agora. Tente novamente." });
  }
});
