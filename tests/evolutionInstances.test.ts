import assert from "node:assert/strict";
import test from "node:test";

import {
  extractQr,
  findPhoneConflict,
  mapConnectionState,
  normalizeInstanceName,
  phoneDigits,
  readConnectionState,
  readFetchedInstance,
} from "../src/lib/evolutionInstances.ts";

test("nome do vendedor vira instância gs- sem acento", () => {
  assert.equal(normalizeInstanceName("João Vendas"), "gs-joao-vendas");
  assert.equal(normalizeInstanceName("gs-gesso"), "gs-gesso");
  assert.equal(normalizeInstanceName("  Loja  Centro!! "), "gs-loja-centro");
  assert.throws(() => normalizeInstanceName("!!!"));
});

test("telefone sai só com dígitos, inclusive de JID", () => {
  assert.equal(phoneDigits("5541999990000@s.whatsapp.net"), "5541999990000");
  assert.equal(phoneDigits("5541999990000:12@s.whatsapp.net"), "5541999990000");
  assert.equal(phoneDigits("(41) 99999-0000"), "41999990000");
  assert.equal(phoneDigits("123"), null);
  assert.equal(phoneDigits(null), null);
});

test("estado da Evolution vira estado do painel", () => {
  assert.equal(mapConnectionState("open"), "conectado");
  assert.equal(mapConnectionState("connecting"), "conectando");
  assert.equal(mapConnectionState("close"), "desconectado");
  assert.equal(mapConnectionState(undefined), "desconectado");
  assert.equal(readConnectionState({ instance: { state: "open" } }), "open");
  assert.equal(readConnectionState({ state: "close" }), "close");
});

test("QR em v2 e v1, com e sem prefixo data:", () => {
  assert.deepEqual(extractQr({ base64: "data:image/png;base64,AAA", pairingCode: "XY12" }), {
    base64: "data:image/png;base64,AAA",
    pairingCode: "XY12",
  });
  assert.equal(extractQr({ qrcode: { base64: "BBB" } }).base64, "data:image/png;base64,BBB");
  assert.deepEqual(extractQr({ count: 0 }), { base64: null, pairingCode: null });
});

test("fetchInstances em v2 (plano) e v1 (aninhado)", () => {
  assert.deepEqual(
    readFetchedInstance({ name: "gs-gesso", connectionStatus: "open", ownerJid: "55419@s.whatsapp.net" }),
    { name: "gs-gesso", state: "open", ownerJid: "55419@s.whatsapp.net" },
  );
  assert.deepEqual(readFetchedInstance({ instance: { instanceName: "gs-a", status: "close" } }), {
    name: "gs-a",
    state: "close",
    ownerJid: null,
  });
  assert.equal(readFetchedInstance({}), null);
});

test("mesmo número em duas instâncias ativas é conflito", () => {
  const others = [
    { instance_name: "gs-a", phone: "5541999990000", active: true },
    { instance_name: "gs-b", phone: "5541888880000", active: false },
  ];
  assert.equal(findPhoneConflict("5541999990000", "gs-c", others), "gs-a");
  assert.equal(findPhoneConflict("5541999990000", "gs-a", others), null);
  assert.equal(findPhoneConflict("5541888880000", "gs-c", others), null);
  assert.equal(findPhoneConflict(null, "gs-c", others), null);
});
