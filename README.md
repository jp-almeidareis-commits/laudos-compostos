# Laudos Compostos

App web da H. Veloso Soares Compostos Engenharia & Manutenção para emitir laudos de integridade de SASC
(sistema de armazenamento subterrâneo de combustíveis).

Este repositório guarda **só o código**. Fotos, PDFs e dados dos postos ficam no Supabase, num banco e num
bucket privados, que só abrem com login de quem está cadastrado na equipe.

## Como funciona

1. **Ficha do posto** (uma vez por posto): tanques físicos, compartimentos, bombas e filtros com número de série.
2. **Campo** (encarregado, no celular): abre o serviço, tira as fotos que a ficha pede (fachada, sumps,
   descargas, bombas, plaquetas, filtros), confere a ficha pelas plaquetas e marca no checklist só o que
   não estiver OK. Sem sinal, as fotos ficam guardadas no aparelho e sobem quando a conexão volta.
3. **Documentos**: laudo de estanqueidade, ART, certificados e croqui em PDF, mais número da ART e datas.
4. **Conferência** (engenheiro): checagens automáticas, diferenças entre a ficha e o campo, conferência opcional
   pelo Claude (lê ensaio, ART e fotos), decisões de texto, devolver para o campo ou aprovar.
5. **Laudo**: o app monta o laudo no modelo da Compostos; "Imprimir / salvar PDF" gera o PDF e "Juntar anexos"
   junta os PDFs marcados e guarda o resultado no serviço.

## Partes

- `index.html`: o app inteiro (GitHub Pages).
- `supabase/migrations/`: tabelas `laudo_*`, regras de acesso (RLS) e o bucket `laudos`.
- `supabase/functions/laudos-conferir/`: função que chama a API do Claude. A chave fica no segredo
  `ANTHROPIC_API_KEY` do Supabase, nunca no código.

## Papéis

- **encarregado**: campo e documentos.
- **engenheiro**: tudo, inclusive aprovar e pedir a conferência do Claude.
- **admin**: tudo, mais cadastrar a equipe.

Para cadastrar alguém: crie o login em Supabase › Authentication › Users › Add user e depois cadastre o mesmo
e-mail na tela Equipe do app.
