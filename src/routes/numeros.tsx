import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Plus, Loader2, QrCode, RefreshCw, Smartphone, Link2, LogOut, Power, AlertTriangle,
} from "lucide-react";
import { whatsappInstances } from "@/lib/whatsappInstances.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/numeros")({
  component: NumerosPage,
});

type ListResult = Extract<Awaited<ReturnType<typeof whatsappInstances>>, { instances: unknown }>;
type Instance = ListResult["instances"][number];

const POLL_MS = 5000;
const QR_REFRESH_MS = 20000;

const stateStyle: Record<string, { label: string; cls: string }> = {
  conectado: { label: "Conectado", cls: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" },
  conectando: { label: "Aguardando QR", cls: "bg-amber-500/15 text-amber-600 border-amber-500/30" },
  desconectado: { label: "Caiu: ler o QR", cls: "bg-red-500/15 text-red-600 border-red-500/30" },
  oficial: { label: "Oficial (Meta)", cls: "bg-sky-500/15 text-sky-600 border-sky-500/30" },
};

function timeAgo(iso: string | null) {
  if (!iso) return "nunca";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `há ${s}s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} dias`;
}

function NumerosPage() {
  const call = useServerFn(whatsappInstances);
  const [data, setData] = useState<ListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ label: "", phone: "", channel: "evolution" as "evolution" | "meta_cloud" });
  const [busy, setBusy] = useState<string | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const [qr, setQr] = useState<{ base64: string | null; pairingCode: string | null } | null>(null);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const r = await call({ data: { action: "list" } });
      if ("instances" in r) {
        setData(r);
        setError(null);
      }
    } catch (e: any) {
      setError(e?.message ?? "Falha ao ler os números");
    } finally {
      loadingRef.current = false;
    }
  }, [call]);

  // Atualiza sozinho enquanto a aba está aberta.
  useEffect(() => {
    load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const fetchQr = useCallback(
    async (name: string) => {
      const r: any = await call({ data: { action: "qr", instance_name: name } });
      if (!r.ok) {
        toast.error(`QR não veio: ${r.error ?? "erro"}`);
        return;
      }
      if (r.connected) {
        toast.success("WhatsApp conectado");
        setQrFor(null);
        setQr(null);
        load();
        return;
      }
      setQr({ base64: r.base64, pairingCode: r.pairingCode });
    },
    [call, load],
  );

  // QR da Evolution vence em ~40s: renova a cada 20s até conectar.
  useEffect(() => {
    if (!qrFor) return;
    fetchQr(qrFor);
    const t = setInterval(() => fetchQr(qrFor), QR_REFRESH_MS);
    return () => clearInterval(t);
  }, [qrFor, fetchQr]);

  // Fecha o QR assim que a lista mostra o número conectado.
  useEffect(() => {
    if (!qrFor || !data) return;
    const row = data.instances.find((i) => i.instance_name === qrFor);
    if (row?.state === "conectado") {
      toast.success(`${row.label} conectado`);
      setQrFor(null);
      setQr(null);
    }
  }, [data, qrFor]);

  async function run(key: string, fn: () => Promise<any>, okMsg: string) {
    setBusy(key);
    try {
      const r = await fn();
      if (r?.ok === false) toast.error(r.error ?? "Falhou");
      else toast.success(okMsg);
      await load();
      return r;
    } catch (e: any) {
      toast.error(e?.message ?? "Falhou");
    } finally {
      setBusy(null);
    }
  }

  async function handleCreate() {
    const r = await run(
      "create",
      () =>
        call({
          data: {
            action: "create",
            label: form.label.trim(),
            channel: form.channel,
            phone: form.phone.trim() || undefined,
          },
        }),
      "Número cadastrado",
    );
    if (r?.ok) {
      setCreateOpen(false);
      setForm({ label: "", phone: "", channel: "evolution" });
      if (r.instance?.channel === "evolution") {
        setQr(null);
        setQrFor(r.instance.instance_name);
      }
    }
  }

  const instances = data?.instances ?? [];
  const sellerName = (id: string | null) =>
    data?.sellers.find((s: any) => s.id === id)?.name ?? "Sem vendedor";
  const qrRow = instances.find((i) => i.instance_name === qrFor);

  return (
    <AppShell
      title="Números e vendedores"
      subtitle="Cada vendedor com o próprio WhatsApp, todos na mesma automação e na mesma base"
      actions={
        <>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-4 w-4 mr-1" /> Atualizar
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Novo número
          </Button>
        </>
      }
    >
      <div className="p-6 lg:p-8 grid gap-6 w-full max-w-[1500px] mx-auto">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Não consegui ler os números</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {data && !data.evolution_ready && (
          <Alert className="border-amber-500/40 bg-amber-500/5">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <AlertTitle>Evolution ainda não ligada ao painel</AlertTitle>
            <AlertDescription>
              Falta configurar no servidor <code>EVOLUTION_API_URL</code> e{" "}
              <code>EVOLUTION_API_KEY</code>. O atendimento atual continua funcionando.
            </AlertDescription>
          </Alert>
        )}
        {data?.evolution_error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>A Evolution respondeu com erro</AlertTitle>
            <AlertDescription className="break-all">{data.evolution_error}</AlertDescription>
          </Alert>
        )}

        {!data && !error && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Lendo os números…
          </div>
        )}

        {data && instances.length === 0 && (
          <Card className="p-8 text-center text-sm text-muted-foreground">
            Nenhum número no painel ainda. Vincule o número que já atende (abaixo) ou cadastre um novo.
          </Card>
        )}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {instances.map((i) => {
            const st = stateStyle[i.state] ?? stateStyle.desconectado;
            const isEvo = i.channel === "evolution";
            return (
              <Card key={i.id} className={`p-5 space-y-3 ${i.active ? "" : "opacity-60"}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{i.label}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {sellerName(i.seller_id)} · <code>{i.instance_name}</code>
                    </p>
                  </div>
                  <Badge variant="outline" className={st.cls}>{st.label}</Badge>
                </div>
                <div className="text-xs text-muted-foreground space-y-1">
                  <p className="flex items-center gap-1">
                    <Smartphone className="h-3 w-3" /> {i.phone ? `+${i.phone}` : "número aparece ao conectar"}
                  </p>
                  <p>Conferido {timeAgo(i.last_state_at)} · última conexão {timeAgo(i.last_connected_at)}</p>
                  {!i.active && <p>Desativado: não recebe novos atendimentos.</p>}
                  {i.note && <p className="text-amber-600">{i.note}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {isEvo && i.state !== "conectado" && i.active && (
                    <Button size="sm" onClick={() => { setQr(null); setQrFor(i.instance_name); }}>
                      <QrCode className="h-4 w-4 mr-1" /> Ler QR
                    </Button>
                  )}
                  {isEvo && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === `wh-${i.instance_name}`}
                      onClick={() =>
                        run(`wh-${i.instance_name}`, () =>
                          call({ data: { action: "sync_webhook", instance_name: i.instance_name } }),
                          "Automação ligada a este número",
                        )
                      }
                    >
                      <Link2 className="h-4 w-4 mr-1" /> Ligar automação
                    </Button>
                  )}
                  {isEvo && i.state === "conectado" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === `out-${i.instance_name}`}
                      onClick={() => {
                        if (!confirm(`Desconectar o WhatsApp de ${i.label}? Vai precisar ler o QR de novo.`)) return;
                        run(`out-${i.instance_name}`, () =>
                          call({ data: { action: "logout", instance_name: i.instance_name } }),
                          "Desconectado",
                        );
                      }}
                    >
                      <LogOut className="h-4 w-4 mr-1" /> Desconectar
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      run(`act-${i.instance_name}`, () =>
                        call({ data: { action: "set_active", instance_name: i.instance_name, active: !i.active } }),
                        i.active ? "Número desativado (histórico mantido)" : "Número reativado",
                      )
                    }
                  >
                    <Power className="h-4 w-4 mr-1" /> {i.active ? "Desativar" : "Reativar"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>

        {data && data.unlinked.length > 0 && (
          <Card className="p-5 space-y-3">
            <div>
              <h2 className="font-semibold">Encontrados na Evolution, fora do painel</h2>
              <p className="text-xs text-muted-foreground">
                Vincular só passa a mostrar aqui. Nada é desconectado nem recriado.
              </p>
            </div>
            <div className="grid gap-2">
              {data.unlinked.map((u: any) => (
                <div key={u.instance_name} className="flex items-center justify-between border rounded-md px-3 py-2 text-sm gap-3">
                  <div className="min-w-0">
                    <code>{u.instance_name}</code>
                    <span className="text-xs text-muted-foreground ml-2">
                      {(stateStyle[u.state] ?? stateStyle.desconectado).label}
                      {u.phone ? ` · +${u.phone}` : ""}
                      {u.instance_name === data.reference_instance ? " · referência da automação" : ""}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === `link-${u.instance_name}`}
                    onClick={() =>
                      run(`link-${u.instance_name}`, () =>
                        call({ data: { action: "link", instance_name: u.instance_name } }),
                        "Vinculado ao painel",
                      )
                    }
                  >
                    Vincular
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo número de vendedor</DialogTitle>
            <DialogDescription>
              Entra na mesma automação do n8n e na mesma base. Não duplica workflow.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label>Nome do vendedor</Label>
              <Input
                placeholder="Ex.: João Vendas"
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Número (opcional, com DDD)</Label>
              <Input
                placeholder="41 99999-0000"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Como conecta</Label>
              <Select
                value={form.channel}
                onValueChange={(v) => setForm({ ...form, channel: v as typeof form.channel })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="evolution">Evolution (QR Code no celular)</SelectItem>
                  <SelectItem value="meta_cloud">Oficial Meta (registrado no Facebook)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button disabled={form.label.trim().length < 2 || busy === "create"} onClick={handleCreate}>
              {busy === "create" && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Cadastrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!qrFor} onOpenChange={(o) => { if (!o) { setQrFor(null); setQr(null); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Conectar {qrRow?.label ?? qrFor}</DialogTitle>
            <DialogDescription>
              No celular: WhatsApp › Aparelhos conectados › Conectar aparelho. O QR se renova sozinho.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 py-2">
            {qr?.base64 ? (
              <img src={qr.base64} alt="QR Code do WhatsApp" className="w-64 h-64 rounded-md border bg-white p-2" />
            ) : (
              <div className="w-64 h-64 flex items-center justify-center border rounded-md">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            )}
            {qr?.pairingCode && (
              <p className="text-xs text-muted-foreground">
                Ou código de pareamento: <code className="text-sm">{qr.pairingCode}</code>
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
