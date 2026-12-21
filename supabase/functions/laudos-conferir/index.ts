// Conferência de um serviço de laudo pelo Claude.
// Lê a ficha, o checklist, os PDFs e as fotos do serviço, manda para a API do Claude
// e grava o resultado em laudo_servicos.analise. A chave fica no segredo ANTHROPIC_API_KEY.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.119.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODELO = "claude-opus-5-5";
const MAX_FOTOS = 90;

const ESQUEMA = {
  type: "object", additionalProperties: false,
  required: ["resumo", "divergencias", "fotos", "conferir", "dados_lidos"],
  properties: {
    resumo: { type: "string", description: "Duas ou três frases: o laudo pode sair? o que mais pesa?" },
    divergencias: {
      type: "array", items: {
        type: "object", additionalProperties: false,
        required: ["item", "ficha", "encontrado", "fonte", "gravidade"],
        properties: {
          item: { type: "string", description: "Ex.: Bomba 03, nº de série" },
          ficha: { type: "string", description: "O que a ficha/serviço diz" },
          encontrado: { type: "string", description: "O que o documento ou a foto mostra" },
          fonte: { type: "string", description: "Ex.: plaqueta (foto bomba:3:plaqueta), ensaio pág. 4, ART" },
          gravidade: { type: "string", enum: ["alta", "media", "baixa"] },
        },
      },
    },
    fotos: {
      type: "array", items: {
        type: "object", additionalProperties: false, required: ["item", "problema"],
        properties: { item: { type: "string" }, problema: { type: "string" } },
      },
    },
    conferir: { type: "array", items: { type: "string" }, description: "Pontos que só o engenheiro pode decidir" },
    dados_lidos: {
      type: "object", additionalProperties: false,
      required: ["art", "art_data", "ensaio_ref", "ensaio_data", "resultado_ensaio", "compartimentos", "plaquetas"],
      properties: {
        art: { type: "string" }, art_data: { type: "string" },
        ensaio_ref: { type: "string" }, ensaio_data: { type: "string" }, resultado_ensaio: { type: "string" },
        compartimentos: {
          type: "array", items: {
            type: "object", additionalProperties: false, required: ["n", "produto", "capacidade_l", "resultado"],
            properties: { n: { type: "string" }, produto: { type: "string" }, capacidade_l: { type: "string" }, resultado: { type: "string" } },
          },
        },
        plaquetas: {
          type: "array", items: {
            type: "object", additionalProperties: false, required: ["foto", "fabricante", "modelo", "serie", "ano"],
            properties: { foto: { type: "string" }, fabricante: { type: "string" }, modelo: { type: "string" }, serie: { type: "string" }, ano: { type: "string" } },
          },
        },
      },
    },
  },
};

const SISTEMA = `Você confere, para o engenheiro responsável, os dados de um laudo de integridade/conformidade de SASC (sistema de armazenamento subterrâneo de combustíveis) de posto revendedor, feito pela H. Veloso Soares Compostos Engenharia & Manutenção.
Você recebe: a ficha do posto conferida em campo (tanques físicos, compartimentos, bombas, filtros), o checklist do encarregado (só as exceções; o resto está OK), os dados do serviço (ART, datas, referência do ensaio), os PDFs (laudo de ensaio de estanqueidade, ART, certificados, croqui) e as fotos, cada uma antes rotulada com o item a que pertence.
Seu trabalho é apontar o que NÃO bate, com a fonte. Regras:
- Compare compartimentos, produtos, capacidades e resultado do ensaio de estanqueidade com a ficha. Capacidade de tanque físico (ex. 30.000 L bipartido 15/15) não é a mesma coisa que de compartimento.
- Compare número de série, modelo, fabricante e ano lidos nas plaquetas das fotos com a ficha. Se a foto estiver ilegível, diga.
- Compare número e data da ART e do ensaio com os dados do serviço. A ART pode ser múltipla (vários postos): confira se este posto está nela.
- A foto "fachada" vira a capa do laudo: precisa mostrar a fachada do posto. Foto de piso, de equipamento ou de outro lugar na capa é gravidade alta.
- Aponte foto que não corresponde ao rótulo (ex.: sump rotulado como descarga), foto repetida em dois itens, foto escura ou tremida, e qualquer sinal de que a foto ou o documento é de outro posto (outro nome, CNPJ, endereço).
- Itens não conformes do checklist sem explicação clara devem ir em "conferir".
- Normas vigentes: ABNT NBR 16795:2019 (ensaio de estanqueidade em SASC) e Portaria MDIC nº 716/2025 (substitui a Portaria Inmetro nº 259/2008); CONAMA 273/2000. "NBR 12786" é erro de digitação recorrente de NBR 13786. Se um documento citar norma revogada, aponte em "conferir".
- "NI" na ficha significa não identificado: não é divergência se o documento também não informa.
- Não invente: se não conseguiu ler, diga que não leu. Escreva em português, frases curtas, sem jargão desnecessário.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const servico = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  const admin = createClient(url, servico, { auth: { persistSession: false } });

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u, error: eu } = await admin.auth.getUser(token);
  if (eu || !u?.user) return json({ erro: "Entre de novo no app." }, 401);
  const { data: m } = await admin.from("laudo_membros").select("papel").eq("user_id", u.user.id).maybeSingle();
  if (!m || !["engenheiro", "admin"].includes(m.papel)) return json({ erro: "Só o engenheiro ou o administrador pode pedir a conferência." }, 403);
  if (!chave) return json({ erro: "A chave da API do Claude ainda não foi colocada no Supabase (segredo ANTHROPIC_API_KEY)." }, 400);

  let body: { servico_id?: number };
  try { body = await req.json(); } catch { return json({ erro: "Pedido inválido" }, 400); }
  const sid = Number(body.servico_id);
  if (!sid) return json({ erro: "Falta o serviço" }, 400);

  const { data: s, error: es } = await admin.from("laudo_servicos").select("*, posto:laudo_postos(*)").eq("id", sid).single();
  if (es || !s) return json({ erro: "Serviço não encontrado" }, 404);
  if (s.analise?.status === "rodando" && Date.now() - Date.parse(s.analise.inicio) < 6 * 60 * 1000) {
    return json({ msg: "A conferência já está rodando." });
  }

  const inicio = new Date().toISOString();
  await admin.from("laudo_servicos").update({ analise: { status: "rodando", inicio, pedido_por: u.user.id } }).eq("id", sid);

  EdgeRuntime.waitUntil(conferir(admin, s, chave, inicio).catch(async (e) => {
    console.error(e);
    await admin.from("laudo_servicos").update({ analise: { status: "erro", inicio, fim: new Date().toISOString(), erro: String(e?.message || e).slice(0, 500) } }).eq("id", sid);
  }));
  return json({ msg: "Conferência começou. Leva de um a três minutos." });
});

// deno-lint-ignore no-explicit-any
async function conferir(admin: any, s: any, chave: string, inicio: string) {
  const { data: arqs, error } = await admin.from("laudo_arquivos").select("*").eq("servico_id", s.id).order("ordem").order("criado_em");
  if (error) throw error;
  // deno-lint-ignore no-explicit-any
  const docs = (arqs || []).filter((a: any) => a.tipo === "documento" && a.item !== "laudo_final");
  // deno-lint-ignore no-explicit-any
  const prio = (it: string) => it === "fachada" ? 0 : /plaqueta/.test(it) ? 1 : /sump|descarga/.test(it) ? 2 : /filtro|bomba/.test(it) ? 3 : 4;
  // deno-lint-ignore no-explicit-any
  const fotos = (arqs || []).filter((a: any) => a.tipo === "foto").sort((a: any, b: any) => prio(a.item) - prio(b.item)).slice(0, MAX_FOTOS);

  const caminhos = [...docs, ...fotos].map((a) => a.caminho);
  const { data: assin, error: ea } = await admin.storage.from("laudos").createSignedUrls(caminhos, 3600);
  if (ea) throw ea;
  const link: Record<string, string> = {};
  // deno-lint-ignore no-explicit-any
  for (const d of assin || []) if (d.signedUrl) link[d.path] = d.signedUrl;

  const p = s.posto;
  const ficha = s.ficha_campo || p.ficha;
  const intro = [
    `Posto: ${p.razao_social} (${p.nome_curto || ""}), CNPJ ${p.cnpj || "?"}, ${p.logradouro || ""} ${p.numero || ""}, ${p.bairro || ""}, ${p.municipio || ""}/${p.uf || ""}.`,
    `Serviço: vistoria ${s.data_vistoria || "?"}, ART ${s.art || "?"} (data ${s.decisoes?.art_data || "?"}), ensaio ref. ${s.decisoes?.ensaio_ref || "?"} de ${s.decisoes?.ensaio_data || "?"}.`,
    `Ficha conferida no campo:\n${JSON.stringify(ficha, null, 1)}`,
    `Ficha que estava cadastrada antes do campo:\n${JSON.stringify(p.ficha, null, 1)}`,
    `Exceções do checklist (o que não está listado está OK; NC = não conforme, NA = não existe):\n${JSON.stringify(s.respostas?.itens || {}, null, 1)}`,
    s.respostas?.obs ? `Observações do encarregado: ${s.respostas.obs}` : "",
    `Documentos anexados: ${docs.map((d: { item: string; nome_original: string }) => `${d.item} (${d.nome_original})`).join("; ") || "nenhum"}.`,
    `Fotos: ${fotos.length}. Cada foto vem logo depois de uma linha "Foto: <item>".`,
  ].filter(Boolean).join("\n\n");

  // deno-lint-ignore no-explicit-any
  const content: any[] = [{ type: "text", text: intro }];
  for (const d of docs) {
    if (!link[d.caminho]) continue;
    content.push({ type: "text", text: `Documento: ${d.item} (${d.nome_original || ""})` });
    content.push({ type: "document", source: { type: "url", url: link[d.caminho] }, title: `${d.item} - ${d.nome_original || ""}`.slice(0, 200) });
  }
  for (const f of fotos) {
    if (!link[f.caminho]) continue;
    content.push({ type: "text", text: `Foto: ${f.item}` });
    content.push({ type: "image", source: { type: "url", url: link[f.caminho] } });
  }
  content.push({ type: "text", text: "Faça a conferência e responda no formato pedido." });

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": chave,
      "anthropic-version": "2026-10-21",
      "anthropic-beta": "server-side-fallback-2026-07-01",
    },
    body: JSON.stringify({
      model: MODELO,
      max_tokens: 16000,
      fallbacks: "default",
      system: SISTEMA,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: { type: "json_schema", schema: ESQUEMA } },
      messages: [{ role: "user", content }],
    }),
  });
  const resp = await r.json();
  if (!r.ok) throw new Error(`API do Claude respondeu ${r.status}: ${resp?.error?.message || JSON.stringify(resp).slice(0, 300)}`);
  if (resp.stop_reason === "refusal") throw new Error("O Claude recusou este pedido. Tente de novo ou confira manualmente.");
  // deno-lint-ignore no-explicit-any
  const texto = (resp.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  let resultado;
  try { resultado = JSON.parse(texto); } catch { throw new Error(resp.stop_reason === "max_tokens" ? "A resposta passou do tamanho máximo." : "Resposta fora do formato."); }

  await admin.from("laudo_servicos").update({
    analise: {
      status: "ok", inicio, fim: new Date().toISOString(), modelo: resp.model, resultado,
      uso: { entrada: resp.usage?.input_tokens, saida: resp.usage?.output_tokens },
      fotos_enviadas: fotos.length, documentos_enviados: docs.length,
    },
  }).eq("id", s.id);
}
