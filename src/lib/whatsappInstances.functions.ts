import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  extractQr,
  findPhoneConflict,
  mapConnectionState,
  normalizeInstanceName,
  phoneDigits,
  readConnectionState,
  readFetchedInstance,
} from "./evolutionInstances";

/**
 * Números de WhatsApp por vendedor (Evolution API).
 *
 * Roda só no servidor. Sem EVOLUTION_API_KEY, usa a ponte do n8n (N8N_PANEL_SECRET). Lê EVOLUTION_API_URL e EVOLUTION_API_KEY de
 * process.env. Toda instância nova recebe o MESMO webhook da instância de
 * referência (a que já atende a GS), então tudo cai na mesma automação do
 * n8n e na mesma base, sem copiar workflow.
 *
 * Variáveis:
 *  - EVOLUTION_API_URL            ex.: https://evo.seudominio.com
 *  - EVOLUTION_API_KEY            chave global da Evolution
 *  - EVOLUTION_REFERENCE_INSTANCE instância que já funciona (padrão: gs-gesso)
 *  - EVOLUTION_WEBHOOK_URL        opcional; se vazio, copia da referência
 */

const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({
    action: z.literal("create"),
    label: z.string().trim().min(2).max(60),
    channel: z.enum(["evolution", "meta_cloud"]).default("evolution"),
    phone: z.string().trim().max(30).optional(),
    seller_id: z.string().uuid().optional(),
  }),
  z.object({ action: z.literal("link"), instance_name: z.string().min(1).max(80) }),
  z.object({ action: z.literal("qr"), instance_name: z.string().min(1).max(80) }),
  z.object({ action: z.literal("logout"), instance_name: z.string().min(1).max(80) }),
  z.object({ action: z.literal("sync_webhook"), instance_name: z.string().min(1).max(80) }),
  z.object({
    action: z.literal("set_active"),
    instance_name: z.string().min(1).max(80),
    active: z.boolean(),
  }),
]);

type Row = {
  id: string;
  instance_name: string;
  label: string;
  channel: "evolution" | "meta_cloud";
  seller_id: string | null;
  phone: string | null;
  state: string;
  state_raw: string | null;
  last_state_at: string | null;
  last_connected_at: string | null;
  webhook_url: string | null;
  note: string | null;
  active: boolean;
};

const DEFAULT_EVENTS = ["MESSAGES_UPSERT", "CONNECTION_UPDATE"];

const DEFAULT_N8N_WEBHOOK_BASE = "https://n8n.srv942445.hstgr.cloud/webhook";

function evoConfig() {
  const url = (process.env.EVOLUTION_API_URL ?? "").replace(/\/+$/, "");
  const key = process.env.EVOLUTION_API_KEY ?? "";
  // Sem a chave no painel, fala com a Evolution pela ponte do n8n da GS,
  // que guarda a chave e só aceita rotas de gestão de instância.
  const bridgeSecret = process.env.N8N_PANEL_SECRET ?? "";
  const bridgeUrl =
    process.env.N8N_HUMAN_OUTBOUND_URL ??
    `${process.env.N8N_WEBHOOK_BASE ?? DEFAULT_N8N_WEBHOOK_BASE}/gs-gesso-human-outbound`;
  const direct = Boolean(url && key);
  return {
    url,
    key,
    direct,
    bridgeSecret,
    bridgeUrl,
    ready: direct || Boolean(bridgeSecret),
    reference: process.env.EVOLUTION_REFERENCE_INSTANCE ?? "gs-gesso",
    webhookOverride: process.env.EVOLUTION_WEBHOOK_URL ?? "",
  };
}

async function evoViaN8n(path: string, init: { method?: string; body?: unknown }) {
  const cfg = evoConfig();
  try {
    const res = await fetch(cfg.bridgeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-n8n-secret": cfg.bridgeSecret },
      body: JSON.stringify({
        action: "evolution_bridge",
        method: init.method ?? "GET",
        path,
        body: init.body,
      }),
      signal: AbortSignal.timeout(25000),
    });
    const data: any = await res.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { ok: false, status: res.status, body: { error: "bridge_invalid_response" } };
    }
    return { ok: Boolean(data.ok), status: Number(data.status ?? 0), body: data.body ?? null };
  } catch (e: any) {
    return { ok: false, status: 0, body: { error: e?.message ?? "bridge network error" } };
  }
}

async function evo(path: string, init: { method?: string; body?: unknown } = {}) {
  const cfg = evoConfig();
  if (!cfg.ready) return { ok: false, status: 0, body: { error: "evolution_not_configured" } };
  if (!cfg.direct) return evoViaN8n(path, init);
  try {
    const res = await fetch(`${cfg.url}${path}`, {
      method: init.method ?? "GET",
      headers: { "Content-Type": "application/json", apikey: cfg.key },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15000),
    });
    const txt = await res.text();
    let body: any = null;
    try {
      body = txt ? JSON.parse(txt) : null;
    } catch {
      body = { raw: txt.slice(0, 500) };
    }
    return { ok: res.ok, status: res.status, body };
  } catch (e: any) {
    return { ok: false, status: 0, body: { error: e?.message ?? "network error" } };
  }
}

/** Webhook da instância de referência (o que já leva ao n8n da GS). */
async function referenceWebhook(): Promise<{ url: string; events: string[] } | null> {
  const cfg = evoConfig();
  if (cfg.webhookOverride) return { url: cfg.webhookOverride, events: DEFAULT_EVENTS };
  const r = await evo(`/webhook/find/${encodeURIComponent(cfg.reference)}`);
  const w = r.body?.webhook ?? r.body;
  const url = w?.url;
  if (!r.ok || !url) return null;
  const events = Array.isArray(w?.events) && w.events.length ? w.events : DEFAULT_EVENTS;
  return { url: String(url), events };
}

async function applyWebhook(instance: string) {
  const ref = await referenceWebhook();
  if (!ref) return { ok: false, error: "webhook_de_referencia_nao_encontrado", url: null };
  const r = await evo(`/webhook/set/${encodeURIComponent(instance)}`, {
    method: "POST",
    body: {
      webhook: {
        enabled: true,
        url: ref.url,
        byEvents: false,
        base64: true,
        events: ref.events,
      },
    },
  });
  return { ok: r.ok, error: r.ok ? null : JSON.stringify(r.body).slice(0, 200), url: ref.url };
}

async function ensureManager(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", ["admin", "gestor"]);
  if (!data || data.length === 0) throw new Error("forbidden: admin ou gestor");
  return supabaseAdmin;
}

async function ensureSeller(supabaseAdmin: any, label: string, sellerId?: string) {
  if (sellerId) return sellerId;
  const key = normalizeInstanceName(label).replace(/^gs-/, "").replace(/-/g, "_");
  const { data: found } = await supabaseAdmin
    .from("gs_sellers")
    .select("id")
    .eq("key", key)
    .maybeSingle();
  if (found) return found.id as string;
  const { data, error } = await supabaseAdmin
    .from("gs_sellers")
    .insert({ key, name: label, role: "vendedor", active: true })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

export const whatsappInstances = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ActionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = (await ensureManager(context.userId)) as any;
    const cfg = evoConfig();
    const table = () => supabaseAdmin.from("gs_whatsapp_instances");

    async function logEvent(event_type: string, payload: Record<string, unknown>) {
      await supabaseAdmin
        .from("gs_whatsapp_events")
        .insert({ event_type, payload: { ...payload, by_user: context.userId } });
    }

    async function getRow(name: string): Promise<Row | null> {
      const { data: row } = await table().select("*").eq("instance_name", name).maybeSingle();
      return row ?? null;
    }

    switch (data.action) {
      case "list": {
        const { data: rows } = await table().select("*").order("created_at");
        const list: Row[] = rows ?? [];

        // Estado ao vivo de todas as instâncias numa chamada só.
        const fetched = cfg.ready ? await evo("/instance/fetchInstances") : null;
        const remote = Array.isArray(fetched?.body)
          ? (fetched!.body as any[]).map(readFetchedInstance).filter(Boolean)
          : [];
        const byName = new Map(remote.map((r: any) => [r.name, r]));
        const now = new Date().toISOString();

        for (const row of list) {
          if (row.channel !== "evolution") continue;
          const live: any = byName.get(row.instance_name);
          let raw: string | null = live?.state ?? null;
          if (!live && cfg.ready && row.active) {
            const s = await evo(`/instance/connectionState/${encodeURIComponent(row.instance_name)}`);
            raw = s.ok ? readConnectionState(s.body) : "nao_existe";
          }
          if (raw === null) continue;
          const state = mapConnectionState(raw);
          const phone = phoneDigits(live?.ownerJid) ?? row.phone;
          const conflict = findPhoneConflict(phone, row.instance_name, list);
          const patch: Partial<Row> = {
            state,
            state_raw: raw,
            last_state_at: now,
            phone: conflict ? row.phone : phone,
            note: conflict ? `Número já ligado a ${conflict}` : row.note?.startsWith("Número já ligado") ? null : row.note,
          };
          if (state === "conectado") patch.last_connected_at = now;
          if (state !== row.state) {
            await logEvent("whatsapp_instance_state", {
              instance: row.instance_name,
              from: row.state,
              to: state,
            });
          }
          Object.assign(row, patch);
          await table().update(patch).eq("id", row.id);
        }

        const known = new Set(list.map((r) => r.instance_name));
        const unlinked = remote
          .filter((r: any) => !known.has(r.name))
          .map((r: any) => ({
            instance_name: r.name,
            state: mapConnectionState(r.state),
            phone: phoneDigits(r.ownerJid),
          }));

        const { data: sellers } = await supabaseAdmin
          .from("gs_sellers")
          .select("id, key, name, active")
          .order("name");

        return {
          ok: true as const,
          evolution_ready: cfg.ready,
          evolution_error: fetched && !fetched.ok ? JSON.stringify(fetched.body).slice(0, 200) : null,
          reference_instance: cfg.reference,
          instances: list,
          unlinked,
          sellers: sellers ?? [],
        };
      }

      case "create": {
        const instance_name = normalizeInstanceName(data.label);
        const existing = await getRow(instance_name);
        if (existing) return { ok: false as const, error: `Já existe o número "${existing.label}"` };

        const phone = phoneDigits(data.phone);
        if (phone) {
          const { data: dup } = await table()
            .select("instance_name")
            .eq("phone", phone)
            .eq("active", true)
            .maybeSingle();
          if (dup) return { ok: false as const, error: `Esse número já está em ${dup.instance_name}` };
        }

        const seller_id = await ensureSeller(supabaseAdmin, data.label, data.seller_id);
        let webhook_url: string | null = null;
        let note: string | null = null;

        if (data.channel === "evolution") {
          if (!cfg.ready) return { ok: false as const, error: "Evolution não configurada no servidor" };
          const has = await evo(`/instance/connectionState/${encodeURIComponent(instance_name)}`);
          if (!has.ok) {
            const created = await evo("/instance/create", {
              method: "POST",
              body: {
                instanceName: instance_name,
                integration: "WHATSAPP-BAILEYS",
                qrcode: true,
                ...(phone ? { number: phone } : {}),
              },
            });
            if (!created.ok) {
              return {
                ok: false as const,
                error: `Evolution recusou: ${JSON.stringify(created.body).slice(0, 200)}`,
              };
            }
          }
          const wh = await applyWebhook(instance_name);
          webhook_url = wh.url;
          if (!wh.ok) note = `Webhook pendente: ${wh.error}`;
        }

        const { data: row, error } = await table()
          .insert({
            instance_name,
            label: data.label,
            channel: data.channel,
            seller_id,
            phone,
            state: data.channel === "meta_cloud" ? "oficial" : "desconectado",
            webhook_url,
            note,
            created_by: context.userId,
          })
          .select("*")
          .single();
        if (error) return { ok: false as const, error: error.message };
        await logEvent("whatsapp_instance_created", { instance: instance_name, channel: data.channel });
        return { ok: true as const, instance: row as Row };
      }

      case "link": {
        // Instância que já existe na Evolution (ex.: a da GS) entra no painel.
        if (await getRow(data.instance_name)) return { ok: true as const };
        const seller_id = await ensureSeller(supabaseAdmin, data.instance_name);
        const { error } = await table().insert({
          instance_name: data.instance_name,
          label: data.instance_name,
          channel: "evolution",
          seller_id,
          created_by: context.userId,
        });
        if (error) return { ok: false as const, error: error.message };
        await logEvent("whatsapp_instance_linked", { instance: data.instance_name });
        return { ok: true as const };
      }

      case "qr": {
        const row = await getRow(data.instance_name);
        if (!row || row.channel !== "evolution") return { ok: false as const, error: "instância não encontrada" };
        const s = await evo(`/instance/connectionState/${encodeURIComponent(row.instance_name)}`);
        if (s.ok && mapConnectionState(readConnectionState(s.body)) === "conectado") {
          return { ok: true as const, connected: true, base64: null, pairingCode: null };
        }
        const r = await evo(`/instance/connect/${encodeURIComponent(row.instance_name)}`);
        if (!r.ok) return { ok: false as const, error: JSON.stringify(r.body).slice(0, 200) };
        const qr = extractQr(r.body);
        await table()
          .update({ state: "conectando", last_state_at: new Date().toISOString() })
          .eq("id", row.id);
        return { ok: true as const, connected: false, ...qr };
      }

      case "logout": {
        const r = await evo(`/instance/logout/${encodeURIComponent(data.instance_name)}`, {
          method: "DELETE",
        });
        await table()
          .update({ state: "desconectado", last_state_at: new Date().toISOString() })
          .eq("instance_name", data.instance_name);
        await logEvent("whatsapp_instance_logout", { instance: data.instance_name, ok: r.ok });
        return { ok: r.ok, error: r.ok ? null : JSON.stringify(r.body).slice(0, 200) };
      }

      case "sync_webhook": {
        const wh = await applyWebhook(data.instance_name);
        await table()
          .update({ webhook_url: wh.url, note: wh.ok ? null : `Webhook pendente: ${wh.error}` })
          .eq("instance_name", data.instance_name);
        return { ok: wh.ok, error: wh.error };
      }

      case "set_active": {
        // Desativar não apaga nada: conversas e histórico ficam.
        await table().update({ active: data.active }).eq("instance_name", data.instance_name);
        await logEvent("whatsapp_instance_active", {
          instance: data.instance_name,
          active: data.active,
        });
        return { ok: true as const };
      }
    }
  });
