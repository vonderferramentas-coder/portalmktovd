/**
 * Revisor de Planilha (revisor-planilha.html), marca VONDER, seção Diagramação.
 * Fluxo: sobe o .xlsx (lido num Worker) -> as colunas são reconhecidas pelo cabeçalho -> as linhas são juntadas por produto
 * -> cada produto mostra todas as suas alterações, com os trechos que mudaram grifados -> exporta .xlsx com a coluna "Resumo da alteração".
 * A planilha é lida no navegador e só vai para o servidor quando a pessoa clica em "Salvar planilha" (revisor-planilha-salvas.js).
 * Checks de revisão: na planilha salva ficam com ela, para a equipe; sem salvar, só neste navegador (localStorage).
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const SRC = document.currentScript && document.currentScript.src;
  const PER_PAGE = 20;

  // ---- funções puras, testadas em revisor-planilha.test.html, nesta pasta ----
  const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // trechos que mudaram entre dois textos, comparando palavra por palavra; "a" e "b" são as posições [início, fim] em cada texto
  function changes(a, b) {
    const wa = [...a.matchAll(/\S+/g)], wb = [...b.matchAll(/\S+/g)];
    let pre = 0; while (pre < wa.length && pre < wb.length && wa[pre][0] === wb[pre][0]) pre++;
    let suf = 0; while (suf < wa.length - pre && suf < wb.length - pre && wa[wa.length - 1 - suf][0] === wb[wb.length - 1 - suf][0]) suf++;
    const n = wa.length - pre - suf, m = wb.length - pre - suf, out = [];
    const span = (w, from, to) => to > from ? [w[from].index, w[to - 1].index + w[to - 1][0].length] : null;
    const push = (i1, i2, j1, j2) => {
      if (i1 === i2 && j1 === j2) return;
      const ra = span(wa, pre + i1, pre + i2), rb = span(wb, pre + j1, pre + j2);
      out.push({ a: ra, b: rb, rem: ra ? a.slice(...ra) : '', add: rb ? b.slice(...rb) : '' });
    };
    // ponytail: acima de 250 mil pares de palavras o miolo vira um trecho só; se precisar de mais detalhe, comparar por frase antes
    if (n * m > 250000) { push(0, n, 0, m); return out; }
    // maior sequência de palavras em comum no miolo (len[at(i, j)] = quantas há a partir de i e j)
    const len = new Uint16Array((n + 1) * (m + 1)), at = (i, j) => i * (m + 1) + j, same = (i, j) => wa[pre + i][0] === wb[pre + j][0];
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[at(i, j)] = same(i, j) ? len[at(i + 1, j + 1)] + 1 : Math.max(len[at(i + 1, j)], len[at(i, j + 1)]);
    let i = 0, j = 0, si = 0, sj = 0;
    while (i < n && j < m) {
      if (same(i, j)) { push(si, i, sj, j); si = ++i; sj = ++j; }
      else if (len[at(i + 1, j)] >= len[at(i, j + 1)]) i++; else j++;
    }
    push(si, n, sj, m);
    return out;
  }
  // texto da coluna "Resumo da alteração" exportada; o tipo vem da coluna Ação
  function summary(action, a, b) {
    const act = norm(action), family = act.includes('familia');
    let text;
    if (family && act.includes('excluid')) text = 'ATRIBUTO EXCLUÍDO DA FAMÍLIA: ' + (a ? `valor que existia "${a}"` : 'sem valor');
    else if (family && act.includes('incluid')) text = 'ATRIBUTO INCLUÍDO NA FAMÍLIA: ' + (b ? `valor "${b}"` : 'sem valor');
    else if (a === b) text = 'SEM MUDANÇA';
    else if (!a) text = `VALOR INCLUÍDO: valor "${b}"`;
    else if (!b) text = `VALOR REMOVIDO: valor que existia "${a}"`;
    else {
      const label = act.includes('nome') ? 'NOME DO ATRIBUTO ALTERADO' : family ? 'FAMÍLIA ALTERADA' : 'ALTERADO';
      const list = changes(a, b).map(c => {
        const type = [c.rem, c.add].every(t => !t || /^[("'+-]*\d/.test(t)) ? 'número/medida' : 'texto';
        return !c.rem ? `Incluído [${type}]: "${c.add}"` : !c.add ? `Removido [${type}]: "${c.rem}"` : `Trocado [${type}]: "${c.rem}" → "${c.add}"`;
      });
      text = label + ': ' + (list.length ? `${list.length} mudança(s): ${list.join('; ')}` : 'mudou só os espaços');
    }
    return text.slice(0, 32767); // limite de caracteres de uma célula do Excel
  }
  // colunas reconhecidas pelo nome no cabeçalho (a exportação do catálogo segue sempre o mesmo modelo); a primeira regra vale mais
  const COLS = { code: [/codigo\s*ovd/, /^(?!.*fg).*(codigo|sku)/], name: [/descri/, /produto/], attr: [/atributo/], action: [/^acao/], old: [/antigo/], nw: [/novo/], group: [/^grupo/], date: [/^data/] };
  function columns(header) {
    const h = header.map(x => norm(x).trim()), c = {};
    for (const k in COLS) { c[k] = -1; for (const re of COLS[k]) { c[k] = h.findIndex(x => re.test(x)); if (c[k] >= 0) break; } }
    c.code2 = h.findIndex((x, i) => i !== c.code && /codigo/.test(x));
    return c;
  }
  // "24/04/2026 10:04" -> "2026-04-24 10:04:00", que ordena como texto e começa no formato do campo de data; vazio quando não há data
  function stamp(s) {
    const m = String(s).match(/^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    const two = v => String(v || 0).padStart(2, '0');
    return m ? `${m[3]}-${two(m[2])}-${two(m[1])} ${two(m[4])}:${two(m[5])}:${two(m[6])}` : '';
  }
  // ordena os produtos da lista por "name", "ovd", "fg", "new" ou "old" (data); quem não tem o dado vai para o fim.
  // Na ordem por data, vale a última alteração exibida de cada produto, e as linhas dele seguem a mesma direção.
  function sortView(view, by, stamps) {
    if (by === 'new' || by === 'old') {
      const dir = by === 'new' ? -1 : 1, cmp = (a, b) => !a - !b || dir * (a < b ? -1 : a > b ? 1 : 0);
      view.forEach(v => { v.idx = [...v.idx].sort((x, y) => cmp(stamps[x], stamps[y])); v.last = v.idx.reduce((m, r) => stamps[r] > m ? stamps[r] : m, ''); });
      return view.sort((a, b) => cmp(a.last, b.last));
    }
    const order = new Intl.Collator('pt-BR', { numeric: true });
    const key = { name: p => p.name, ovd: p => p.code, fg: p => [...p.alts].sort(order.compare)[0] || '' }[by];
    return view.sort((a, b) => { const x = key(a.p), y = key(b.p); return !x - !y || order.compare(x, y); });
  }
  // um produto por Código OVD, do menor para o maior. Linha sem ele vale pelo segundo código (entrando no produto
  // que usa esse código, quando é um só) e, sem nenhum código, pelo nome. Quem não tem Código OVD fica no fim.
  function groupProducts(rows, c) {
    const map = new Map(), owner = new Map(), text = (r, i) => i < 0 ? '' : String(r[i] ?? '').trim();
    rows.forEach(r => { // segundo código -> Código OVD; vazio quando aparece com mais de um
      const code = text(r, c.code), alt = text(r, c.code2);
      if (code && alt) owner.set(alt, owner.has(alt) && owner.get(alt) !== code ? '' : code);
    });
    rows.forEach((r, i) => {
      const alt = text(r, c.code2), code = text(r, c.code) || owner.get(alt) || '', name = text(r, c.name);
      const k = code || (alt ? 'alt ' + alt : 'nome ' + name);
      let p = map.get(k); if (!p) map.set(k, p = { code, alts: [], name: '', rows: [] });
      if (alt && !p.alts.includes(alt)) p.alts.push(alt);
      p.name ||= name; p.rows.push(i);
    });
    const order = new Intl.Collator('pt-BR', { numeric: true }), list = [...map.values()];
    list.forEach(p => { p.find = norm([p.code, ...p.alts, p.name].join(' ')); });
    return list.sort((a, b) => !a.code - !b.code || order.compare(a.code || a.alts[0] || '', b.code || b.alts[0] || ''));
  }
  // assinatura curta de uma linha (hash cyrb53): o check continua valendo quando a mesma alteração sobe de novo
  function signature(parts) {
    const s = parts.join('\u001f');
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  // checks de uma planilha salva: um bit por linha, em base64 (246 mil linhas cabem em 41 mil caracteres)
  function toBits(list) {
    let max = -1; list.forEach(r => { if (r > max) max = r; });
    const bytes = new Uint8Array((max >> 3) + 1); list.forEach(r => { bytes[r >> 3] |= 1 << (r & 7); });
    let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }
  function fromBits(text) {
    const s = atob(text || ''), set = new Set();
    for (let i = 0; i < s.length; i++) { const b = s.charCodeAt(i); if (b) for (let k = 0; k < 8; k++) if (b & (1 << k)) set.add(i * 8 + k); }
    return set;
  }
  window.RevisorPlanilha = { changes, summary, columns, groupProducts, stamp, sortView, signature, toBits, fromBits };

  if (!$('rpDrop')) return; // carregado pelo teste, sem a página
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const colName = i => { let n = '', k = i; do { n = String.fromCharCode(65 + k % 26) + n; k = Math.floor(k / 26) - 1; } while (k >= 0); return n; };
  const nf = n => n.toLocaleString('pt-BR');
  const plural = (n, one, many) => nf(n) + ' ' + (n === 1 ? one : many);
  let header = [], rows = [], col = {}, fileName = '', pendingName = '', exportName = '', exporting = false;
  let products = [], attrs = [], groups = [], stamps = [], sigs = [], view = [], page = 0;
  // checks de planilha não salva. ponytail: ficam só neste navegador e linhas idênticas dividem o mesmo check; salvar a planilha resolve os dois
  const STORE = 'revisorPlanilha.revisadas';
  const stored = () => { try { return new Set((localStorage.getItem(STORE) || '').split(',').filter(Boolean)); } catch { return new Set(); } };
  let done = stored();
  let shared = null; // checks da planilha salva aberta: { has(linha), set(linhas, marcado) }
  const emit = () => document.dispatchEvent(new Event('rp-estado')); // avisa a parte das planilhas salvas
  const worker = new Worker(new URL('revisor-planilha-worker.js', SRC));
  const say = (t, err) => { $('rpError').hidden = !err; if (err) $('rpStatus').textContent = ''; (err ? $('rpError') : $('rpStatus')).textContent = t; };
  // libera a tela depois de ler ou gravar; limpar o campo permite escolher o mesmo arquivo de novo
  const idle = () => { exporting = false; $('rpDrop').classList.remove('is-loading'); $('rpFile').value = ''; $('rpExport').disabled = !view.length; $('rpExport').textContent = 'Exportar .xlsx'; };
  const fail = msg => { idle(); say('Não foi possível processar a planilha: ' + msg, true); emit(); };
  const cell = (r, c) => c < 0 ? '' : String(rows[r][c] ?? '');
  // os dois vazios só contam quando a Ação é de família (campo incluído ou excluído); o resumo exportado segue a mesma regra
  const changed = r => { const a = cell(r, col.old); return a !== cell(r, col.nw) || (!a && norm(cell(r, col.action)).includes('familia')); };

  const sig = r => sigs[r] || (sigs[r] = signature([col.code, col.code2, col.attr, col.action, col.date, col.old, col.nw]
    .concat(cell(r, col.code) || cell(r, col.code2) ? [] : [col.name]).map(c => cell(r, c)))); // sem código, o nome separa os produtos
  const isDone = r => shared ? shared.has(r) : done.has(sig(r));
  function save() {
    try { localStorage.setItem(STORE, [...done].join(',')); }
    catch { say('Não foi possível guardar os checks neste navegador. Eles valem só até fechar a página.', true); }
  }

  function loadFile(file) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) return say('Envie um arquivo .xlsx.', true);
    pendingName = file.name; $('rpError').hidden = true;
    $('rpDrop').classList.add('is-loading'); say('Lendo a planilha. Arquivos grandes levam cerca de um minuto, não feche a página.'); emit();
    file.arrayBuffer().then(buffer => worker.postMessage({ op: 'read', buffer }, [buffer])).catch(e => fail(e.message));
  }
  // o resultado da planilha anterior não vale mais
  function reject(msg) {
    products = []; view = []; rows = []; shared = null; $('rpWork').hidden = true; $('rpDrop').classList.remove('is-done');
    $('rpDrop').querySelector('strong').textContent = fileName; say(msg, true); emit();
  }
  const DROP = ['strong', 'span'].map(t => $('rpDrop').querySelector(t).textContent); // textos da área sem planilha
  function close() {
    products = []; view = []; rows = []; shared = null; $('rpWork').hidden = true; $('rpDrop').classList.remove('is-done');
    ['strong', 'span'].forEach((t, i) => { $('rpDrop').querySelector(t).textContent = DROP[i]; }); say(''); emit();
  }
  function show(data, name, marks) {
    fileName = name;
    header = data.header.map((h, i) => String(h).trim() || 'Coluna ' + colName(i));
    rows = data.rows.filter(r => r.some(v => v !== ''));
    col = columns(header);
    const missing = [['code', 'CodigoOVD'], ['attr', 'Atributo'], ['old', 'Valor Antigo'], ['nw', 'Valor Novo']].filter(([k]) => col[k] < 0).map(m => m[1]);
    if (missing.length) return reject('A primeira linha da planilha precisa ter também: ' + missing.join(', ') + '.');
    if (!rows.length) return reject('A planilha não tem linhas de dados.');
    products = groupProducts(rows, col); sigs = []; shared = marks || null;
    const cnt = new Map();
    for (let i = 0; i < rows.length; i++) { const v = cell(i, col.attr); cnt.set(v, (cnt.get(v) || 0) + 1); }
    const sorted = [...cnt].sort((a, b) => b[1] - a[1]);
    attrs = sorted.map(a => a[0]);
    $('rpAttr').innerHTML = '<option value="-1">Todos os atributos</option>' + sorted.map(([v, n], i) => `<option value="${i}">${esc(v || '(sem atributo)')} (${nf(n)})</option>`).join('');
    groups = [...new Set(rows.map((_, i) => cell(i, col.group).trim()))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
    $('rpGroup').innerHTML = '<option value="-1">Todos os grupos</option>' + groups.map((g, i) => `<option value="${i}">${esc(g)}</option>`).join('');
    $('rpGroup').disabled = !groups.length;
    $('rpAlt').disabled = col.code2 < 0;
    stamps = rows.map((_, i) => stamp(cell(i, col.date)));
    const known = stamps.filter(Boolean).map(s => s.slice(0, 10)).sort();
    [...$('rpSort').options].forEach(o => { o.disabled = (o.value === 'new' || o.value === 'old') && !known.length || o.value === 'fg' && col.code2 < 0; });
    if ($('rpSort').selectedOptions[0].disabled) $('rpSort').value = 'ovd';
    ['rpFrom', 'rpTo'].forEach(id => { const f = $(id); f.disabled = !known.length; f.min = known[0] || ''; f.max = known[known.length - 1] || ''; });
    reset(); $('rpWork').hidden = false;
    $('rpDrop').classList.add('is-done');
    $('rpDrop').querySelector('strong').textContent = fileName;
    $('rpDrop').querySelector('span').textContent = 'Clique ou arraste outro arquivo para trocar';
    say(''); emit();
  }
  // as listas de códigos (OVD e FG), do menor para o maior, acompanham o grupo escolhido
  function fillCodes() {
    const g = groups[$('rpGroup').value];
    const list = g === undefined ? products : products.filter(p => p.rows.some(r => cell(r, col.group).trim() === g));
    const order = new Intl.Collator('pt-BR', { numeric: true });
    const options = pairs => pairs.sort((a, b) => order.compare(a[0], b[0])).map(([v, name]) => `<option value="${esc(v)}">${esc(name)}</option>`).join('');
    $('rpCodes').innerHTML = options(list.filter(p => p.code).map(p => [p.code, p.name]));
    $('rpAlts').innerHTML = options(list.flatMap(p => p.alts.map(a => [a, p.name])));
  }
  function reset() {
    ['rpSearch', 'rpCode', 'rpAlt', 'rpFrom', 'rpTo'].forEach(id => $(id).value = '');
    $('rpGroup').value = '-1'; $('rpAttr').value = '-1'; $('rpPending').checked = false;
    fillCodes(); filter();
  }
  worker.onerror = e => fail(e.message || 'o leitor de planilhas parou. Recarregue a página');
  worker.onmessage = ev => {
    const m = ev.data; idle();
    if (m.error) return fail(m.error);
    if (m.op === 'read') show(m, pendingName);
    else if (m.op === 'write') {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([m.out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = exportName.replace(/\.xlsx$/i, '') + '_resumo.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      say('Planilha exportada.');
    }
  };

  // produtos que passam na busca e nos códigos; linhas deles que passam no grupo, na data e no atributo
  function filter() {
    const q = norm($('rpSearch').value.trim()), code = $('rpCode').value.trim(), alt = $('rpAlt').value.trim(), n = +$('rpAttr').value, g = groups[$('rpGroup').value];
    const from = $('rpFrom').value, to = $('rpTo').value, pending = $('rpPending').checked;
    const pass = r => (!pending || !isDone(r)) && (n < 0 || cell(r, col.attr) === attrs[n]) && (g === undefined || cell(r, col.group).trim() === g)
      && (!(from || to) || inRange(stamps[r].slice(0, 10)));
    const inRange = d => !!d && (!from || d >= from) && (!to || d <= to);
    let total = 0; view = []; page = 0;
    for (const p of products) {
      if ((q && !p.find.includes(q)) || !p.code.startsWith(code) || (alt && !p.alts.some(a => a.startsWith(alt)))) continue;
      const idx = p.rows.filter(pass);
      if (!idx.length) continue;
      total += idx.reduce((s, r) => s + changed(r), 0);
      view.push({ p, idx });
    }
    sortView(view, $('rpSort').value, stamps);
    $('rpStats').textContent = view.length ? `${plural(view.length, 'produto', 'produtos')} e ${plural(total, 'alteração', 'alterações')}` : '';
    $('rpExport').disabled = exporting || !view.length;
    draw();
  }

  // grifa os trechos que mudaram de um dos lados ("a" = antes, "b" = depois)
  function mark(s, parts, side, cls) {
    let h = '', from = 0;
    for (const p of parts) { const r = p[side]; if (!r) continue; h += esc(s.slice(from, r[0])) + `<mark class="${cls}">${esc(s.slice(...r))}</mark>`; from = r[1]; }
    return h + esc(s.slice(from));
  }
  // mudança que o grifo sozinho não deixa clara
  function hint(a, b, parts) {
    if (a === b) return '';
    if (!parts.length) return 'Mudou só os espaços';
    if (parts.every(p => p.rem.toLowerCase() === p.add.toLowerCase())) return 'Mudou só maiúscula/minúscula';
    return parts.every(p => norm(p.rem) === norm(p.add)) ? 'Mudou só a acentuação' : '';
  }
  // "VALOR ALTERADO" -> "Valor alterado"
  const sentence = s => s && s === s.toUpperCase() ? s[0] + s.slice(1).toLowerCase() : s;
  const NONE = '<span class="rp-none">Vazio</span>';
  function line(r) {
    const a = cell(r, col.old), b = cell(r, col.nw), parts = changes(a, b);
    const attr = cell(r, col.attr).trim(), action = sentence(cell(r, col.action).trim());
    const notes = [attr ? action : '', cell(r, col.date), hint(a, b, parts)].filter(Boolean);
    let values;
    if (a === b) values = `<td colspan="2" class="rp-same">${a ? `<b>Sem mudança</b> ${esc(a)}` : 'Sem valor'}</td>`;
    else values = `<td data-label="Antes">${a ? mark(a, parts, 'a', 'rp-del') : NONE}</td><td data-label="Depois">${!b ? NONE : a ? mark(b, parts, 'b', 'rp-ins') : esc(b)}</td>`;
    return `<tr><td class="rp-check"><label><input type="checkbox" data-r="${r}" aria-label="Revisada: ${esc(attr || action || 'sem atributo')}"></label></td><th scope="row">${esc(attr || action || '(sem atributo)')}${notes.length ? `<small>${esc(notes.join(' · '))}</small>` : ''}</th>${values}</tr>`;
  }
  function card({ p, idx }, i) {
    const first = idx[0], n = idx.reduce((s, r) => s + changed(r), 0);
    const code = (label, v) => v ? `<span class="rp-code">${esc(label)} <b>${esc(v)}</b></span>` : '';
    const group = cell(first, col.group);
    // na ordem por data as linhas já vêm ordenadas; nas outras, o que não mudou fica por último
    const ordered = ['new', 'old'].includes($('rpSort').value) ? idx : [...idx].sort((x, y) => changed(y) - changed(x));
    const title = p.name || (p.code || p.alts.length ? 'Produto sem descrição na planilha' : 'Linhas sem código e sem descrição');
    return `<article class="rp-product" data-v="${page * PER_PAGE + i}"><header><div><h2>${esc(title)}</h2><p class="rp-codes">${p.code ? code(header[col.code], p.code) : '<span class="rp-nocode">Sem Código OVD na planilha</span>'}${p.alts.map(a => code(header[col.code2], a)).join('')}${group ? `<span>${esc(group)}</span>` : ''}</p></div><span class="rp-count">${n ? plural(n, 'alteração', 'alterações') : 'Sem mudança'}</span><label class="rp-all"><input type="checkbox" data-all><span></span></label></header>`
      + `<table><thead><tr><th scope="col" aria-label="Revisada"></th><th scope="col">Atributo</th><th scope="col">Antes</th><th scope="col">Depois</th></tr></thead><tbody>${ordered.map(line).join('')}</tbody></table></article>`;
  }
  // marca as caixas de um bloco; o check do produto sai sozinho quando todas as alterações dele estão marcadas
  function sync(el) {
    const { p, idx } = view[el.dataset.v], all = p.rows.every(isDone), box = el.querySelector('[data-all]');
    el.querySelectorAll('[data-r]').forEach(i => { i.checked = isDone(+i.dataset.r); });
    box.checked = all; box.indeterminate = !all && p.rows.some(isDone);
    const left = p.rows.filter(r => !isDone(r)), shown = new Set(idx);
    box.nextElementSibling.textContent = all ? 'Revisado' : idx.every(isDone) ? `Faltam ${nf(left.length)} fora do filtro` : left.some(r => !shown.has(r)) ? 'Marcar as exibidas' : 'Marcar todas';
    el.classList.toggle('is-done', all);
  }
  // ponytail: um produto com milhares de linhas é desenhado inteiro; se isso pesar, recolher a partir de um limite
  function draw() {
    const pages = Math.ceil(view.length / PER_PAGE);
    $('rpList').innerHTML = view.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(card).join('');
    $('rpList').querySelectorAll('.rp-product').forEach(sync);
    $('rpEmpty').hidden = !!view.length;
    $('rpEmpty').textContent = $('rpPending').checked ? 'Nada falta revisar com esses filtros.' : 'Nenhum produto encontrado com esses filtros.';
    $('rpPager').hidden = pages < 2;
    $('rpPage').textContent = `Página ${nf(page + 1)} de ${nf(pages)}`;
    $('rpPrev').disabled = page === 0; $('rpNext').disabled = page >= pages - 1;
  }
  const go = step => { page += step; draw(); $('rpWork').scrollIntoView({ block: 'start' }); };

  // ---- controles ----
  $('rpFile').addEventListener('change', e => loadFile(e.target.files[0]));
  ['dragover', 'dragenter'].forEach(t => $('rpDrop').addEventListener(t, e => { e.preventDefault(); $('rpDrop').classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(t => $('rpDrop').addEventListener(t, e => { e.preventDefault(); $('rpDrop').classList.remove('is-over'); if (t === 'drop') loadFile(e.dataTransfer.files[0]); }));
  ['rpAttr', 'rpFrom', 'rpTo', 'rpSort', 'rpPending'].forEach(id => $(id).addEventListener('change', filter));
  $('rpGroup').addEventListener('change', () => { $('rpCode').value = $('rpAlt').value = ''; fillCodes(); filter(); });
  let wait = 0; ['rpSearch', 'rpCode', 'rpAlt'].forEach(id => $(id).addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(filter, 150); }));
  $('rpClear').addEventListener('click', reset);
  $('rpList').addEventListener('change', e => {
    const input = e.target, el = input.closest('.rp-product'), { idx } = view[el.dataset.v];
    // o check do produto marca todas as alterações exibidas; se já estavam todas marcadas, desmarca
    const all = 'all' in input.dataset, list = all ? idx : [+input.dataset.r], on = all ? !idx.every(isDone) : input.checked;
    if (shared) shared.set(list, on);
    else { list.forEach(r => on ? done.add(sig(r)) : done.delete(sig(r))); save(); }
    sync(el);
  });
  const refresh = () => $('rpList').querySelectorAll('.rp-product').forEach(sync);
  window.addEventListener('storage', e => { if (e.key === STORE) { done = stored(); refresh(); } }); // outra aba marcou
  $('rpPrev').addEventListener('click', () => go(-1));
  $('rpNext').addEventListener('click', () => go(1));

  // exporta as linhas que estão na lista (com os filtros e na ordem escolhida), juntas por produto, com o resumo logo depois do valor novo
  $('rpExport').addEventListener('click', () => {
    if (!view.length) return;
    const had = header.findIndex(h => norm(h).startsWith('resumo da alteracao')); // planilha que já tem a coluna: ela é refeita
    const pos = had >= 0 ? had : col.nw + 1;
    const put = (row, v) => { const out = header.map((_, i) => row[i] ?? ''); out.splice(pos, had >= 0 ? 1 : 0, v); return out; };
    const aoa = [put(header, 'Resumo da alteração (Valor Antigo → Valor Novo)')];
    view.forEach(v => v.idx.forEach(r => aoa.push(put(rows[r], summary(cell(r, col.action), cell(r, col.old), cell(r, col.nw))))));
    const wide = { [col.name]: 50, [col.attr]: 32, [col.action]: 28, [col.old]: 40, [col.nw]: 40 };
    const widths = put(header.map((_, i) => wide[i] || 16), 100);
    exportName = fileName; exporting = true; $('rpExport').disabled = true; $('rpExport').textContent = 'Gerando…'; say('Gerando o .xlsx. Pode levar cerca de um minuto.');
    worker.postMessage({ op: 'write', aoa, widths });
  });

  // o que a parte das planilhas salvas usa
  window.RevisorPlanilha.tela = {
    open: show, close, say, refresh,
    isOpen: () => !$('rpWork').hidden,
    isReading: () => $('rpDrop').classList.contains('is-loading'),
    current: () => shared,
    share(marks) { shared = marks; refresh(); },
    snapshot: () => ({ header, rows, name: fileName, products: products.length }),
    checkedRows: () => rows.map((_, i) => i).filter(isDone),
  };
})();
