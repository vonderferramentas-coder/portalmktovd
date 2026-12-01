# Revisor de Planilha (marca VONDER, seção Diagramação)

Tudo da tela mora nesta pasta, para facilitar uma reorganização futura do projeto.

| Arquivo | Para que serve |
|---|---|
| `revisor-planilha.js` | Lógica da tela: colunas reconhecidas pelo cabeçalho, linhas juntadas por produto (do menor código para o maior), filtros de grupo, código OVD, código FG e data da última alteração, ordenação por código, nome ou data, opção de ver só o que falta revisar, trechos alterados palavra por palavra, páginas de 20 produtos, exportação com a coluna "Resumo da alteração" |
| `revisor-planilha-worker.js` | Lê e grava o .xlsx, e compacta e abre as planilhas salvas, em segundo plano (planilha com mais de 240 mil linhas). Usa `../vendor/xlsx.full.min.js` |
| `revisor-planilha-salvas.js` | Planilhas salvas da equipe: lista, salvar, abrir, excluir e gravação dos checks |
| `revisor-planilha.css` | Visual da tela |
| `revisor-planilha.test.html` | Teste do resumo da alteração, das colunas, do agrupamento, da ordenação e da gravação dos checks (abrir no navegador: `data-result` vira `ok`) |

## Colunas esperadas

A primeira linha da planilha precisa ter `CodigoOVD`, `Atributo`, `Valor Antigo` e `Valor Novo`. Se existirem, também são usadas: `Descrição Completa` (nome do produto), um segundo código, `Grupo`, `Data de Última Alteração` e `Ação`.

Linha sem `CodigoOVD` é agrupada pelo segundo código (entra no produto que usa esse código, quando é um só) e, sem nenhum código, pelo nome. Esses produtos ficam no fim da lista, marcados como "Sem Código OVD na planilha".

## Fora desta pasta (ao mover, ajustar)

- `revisor-planilha.html` na raiz: URL e menu dependem do nome (regra do AGENTS.md). Aponta para os arquivos desta pasta.
- `portal-shell.js`: grupo "Diagramação" e item "Revisor de Planilha" em `NAV_ITEMS` (`brands:['default']`, só VONDER).
- `sync-backend.js`: leitura e gravação no `portalStore`.
- `scripts/backup_portalstore.py`: ignora os documentos `revisor-dados-`.
- `vendor/xlsx.full.min.js`: usado pelo Worker (caminho relativo ao Worker: `../vendor/`).

A planilha é lida no navegador e só vai para o servidor quando alguém clica em "Salvar planilha".

## Planilhas salvas

Ficam no `portalStore` do Firestore, para todo usuário ativo do portal:

| Documento | Conteúdo |
|---|---|
| `revisor-planilhas-v1` | Lista: nome, quantidade de linhas e produtos, tamanho, quem salvou e quando |
| `revisor-dados-<id>-<n>` | Planilha compactada (gzip em base64), em pedaços de até 900 mil caracteres. Fora do backup diário |
| `revisor-checks-<id>` | Checks da planilha, um bit por linha |

O conjunto das planilhas salvas tem teto de 200 milhões de caracteres (constante `LIMIT`). Os checks de planilha salva são gravados sozinhos e juntados com os de outras pessoas. Planilha não salva guarda os checks no `localStorage` (chave `revisorPlanilha.revisadas`), só como assinaturas das linhas, sem o conteúdo.
