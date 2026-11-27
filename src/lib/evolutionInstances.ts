/**
 * Regras puras dos números de WhatsApp (sem rede), para testar sem servidor.
 */

export type InstanceState = "conectado" | "conectando" | "desconectado" | "oficial";

/** Nome técnico da instância na Evolution a partir do nome do vendedor. */
export function normalizeInstanceName(label: string): string {
  const slug = String(label ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!slug) throw new Error("nome vazio");
  return slug.startsWith("gs-") ? slug : `gs-${slug}`;
}

/** Só dígitos; aceita JID da Evolution (5541...@s.whatsapp.net). */
export function phoneDigits(value: unknown): string | null {
  const raw = String(value ?? "").split("@")[0].split(":")[0];
  const d = raw.replace(/\D/g, "");
  return d.length >= 10 ? d : null;
}

/** Estado da Evolution (open/connecting/close/...) para o estado do painel. */
export function mapConnectionState(raw: unknown): InstanceState {
  const s = String(raw ?? "").toLowerCase();
  if (s === "open" || s === "connected") return "conectado";
  if (s === "connecting" || s === "qrcode" || s === "qr") return "conectando";
  return "desconectado";
}

/** Lê o estado de respostas de /instance/connectionState em v1 e v2. */
export function readConnectionState(body: any): string | null {
  return body?.instance?.state ?? body?.state ?? body?.connectionStatus ?? null;
}

/** Lê o QR de /instance/connect (v2: base64/code/pairingCode; v1: qrcode.base64). */
export function extractQr(body: any): { base64: string | null; pairingCode: string | null } {
  const base = body?.base64 ?? body?.qrcode?.base64 ?? body?.qr?.base64 ?? null;
  const base64 =
    typeof base === "string" && base.length > 0
      ? base.startsWith("data:")
        ? base
        : `data:image/png;base64,${base}`
      : null;
  const pairingCode = body?.pairingCode ?? body?.qrcode?.pairingCode ?? null;
  return { base64, pairingCode: pairingCode ? String(pairingCode) : null };
}

/** Normaliza uma instância de /instance/fetchInstances (v1 e v2). */
export function readFetchedInstance(item: any): {
  name: string;
  state: string | null;
  ownerJid: string | null;
} | null {
  const inst = item?.instance ?? item;
  const name = inst?.instanceName ?? inst?.name ?? null;
  if (!name) return null;
  return {
    name: String(name),
    state: inst?.connectionStatus ?? inst?.status ?? inst?.state ?? null,
    ownerJid: inst?.ownerJid ?? inst?.owner ?? inst?.number ?? null,
  };
}

/**
 * Número já ligado a outra instância ativa? Evita dois vendedores no mesmo
 * WhatsApp (mensagens em dobro).
 */
export function findPhoneConflict(
  phone: string | null,
  instanceName: string,
  others: { instance_name: string; phone: string | null; active: boolean }[],
): string | null {
  if (!phone) return null;
  const hit = others.find(
    (o) => o.active && o.instance_name !== instanceName && o.phone === phone,
  );
  return hit ? hit.instance_name : null;
}
