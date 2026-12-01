/**
 * Planilhas salvas do Revisor de Planilha, para a equipe (mesmo esquema da biblioteca do Consolidado, via SyncBackend).
 * Documentos: índice (lista) + conteúdo compactado em pedaços + checks (um bit por linha). Formato: LEIA-ME.md desta pasta.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const R = window.RevisorPlanilha;
  const INDEX = 'revisor-planilhas-v1', DATA = 'revisor-dados-', CHECKS = 'revisor-checks-';
  const LIMIT = 200e6; // caracteres somando todas as planilhas salvas; o plano gratuito do Firestore tem 1 GiB para o portal inteiro
  const WORKER = new URL('revisor-planilha-worker.js', document.currentScript.src);
  const GONE = 'Esta planilha foi excluída. Os checks não são mais salvos';

  // checks de uma planilha salva: gravados sozinhos, aplicando só os cliques desta pessoa sobre a versão mais nova.
  // "io" liga ao banco e à tela ({ backend, status(texto, marks), changed(marks) }), para o teste rodar sem eles.
  function createMarks(id, io) {
    const bits = new Set(), pending = new Map(); let timer = 0, running = null, gone = false;
    const apply = (r, on) => on ? bits.add(r) : bits.delete(r);
    // troca pelo que está no banco, sem desfazer o que ainda não foi gravado
    const load = next => { bits.clear(); next.forEach(r => bits.add(r)); pending.forEach((on, r) => apply(r, on)); };
    const schedule = ms => { clearTimeout(timer); timer = setTimeout(() => marks.flush(), ms); };
    const marks = {
      id, load, has: r => bits.has(r),
      set(rows, on) {
        rows.forEach(r => { apply(r, on); if (!gone) pending.set(r, on); });
        if (gone) return io.status(GONE, marks);
        io.status('Salvando os checks', marks); schedule(1500);
      },
      dirty: () => !!running || pending.size > 0,
      stop() { gone = true; pending.clear(); clearTimeout(timer); },
      // devolve a gravação em andamento, para quem precisa esperar por ela
      flush() { clearTimeout(timer); if (!running && pending.size) running = send(); return running || Promise.resolve(); },
    };
    async function send() {
      let wait = 1500;
      const sending = new Map(pending);
      try {
        let saved = null;
        for (let attempt = 0; attempt < 3 && !saved; attempt++) {
          const record = await io.backend.get(CHECKS + id);
          if (!record.updated_at) { marks.stop(); io.status(GONE, marks); return; } // o documento nasce com a planilha: sem ele, ela foi excluída
          const next = R.fromBits(record.v);
          sending.forEach((on, r) => on ? next.add(r) : next.delete(r));
          if (!(await io.backend.put(CHECKS + id, R.toBits(next), record.updated_at)).conflict) saved = next;
        }
        if (!saved) throw new Error('conflito');
        sending.forEach((on, r) => { if (pending.get(r) === on) pending.delete(r); });
        load(saved); // traz o que outras pessoas marcaram
        io.changed(marks); io.status(pending.size ? 'Salvando os checks' : 'Planilha salva para a equipe, checks em dia', marks);
      } catch (_) {
        wait = 10000; io.status('Não foi possível salvar os checks. Nova tentativa em instantes, não feche a página', marks);
      } finally { running = null; if (pending.size) schedule(wait); }
    }
    return marks;
  }
  R.createMarks = createMarks;
  const tela = R.tela; if (!tela) return; // carregado pelo teste, sem a página
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = n => Number(n || 0).toLocaleString('pt-BR');
  const keys = e => Array.from({ length: e.chunks }, (_, i) => DATA + e.id + '-' + i);
  let list = [], saving = false;

  const note = text => { $('rpSaveStatus').textContent = text; };
  // um Worker por tarefa: ao terminar, a memória da planilha grande é liberada
  const job = message => new Promise((ok, fail) => {
    const worker = new Worker(WORKER);
    worker.onmessage = e => { worker.terminate(); e.data.error ? fail(new Error(e.data.error)) : ok(e.data); };
    worker.onerror = e => { worker.terminate(); fail(new Error(e.message || 'o leitor de planilhas parou')); };
    worker.postMessage(message);
  });
  // grava um documento novo ou falha
  async function create(key, value) { if ((await SyncBackend.put(key, value, 0)).conflict) throw new Error('já existe um registro com esse nome, tente de novo'); }

  async function readIndex() { const record = await SyncBackend.get(INDEX); return { items: Array.isArray(record.v) ? record.v : [], version: record.updated_at || 0 }; }
  // muda a lista por cima da versão mais nova; se alguém gravar no meio, tenta de novo
  async function changeIndex(change) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { items, version } = await readIndex(), next = change(items);
      if (!(await SyncBackend.put(INDEX, next, version)).conflict) { list = next; return; }
    }
    throw new Error('a lista foi alterada por outra pessoa, tente de novo');
  }

  async function myName() {
    try { const context = await window.PortalFirebase.currentContext(), profile = context.profile || {}; return profile.name || profile.displayName || context.user.email || ''; } catch (_) { return ''; }
  }

  // um objeto de checks por planilha durante a visita: reabrir não perde o que ainda falta gravar
  const opened = new Map();
  const io = {
    backend: SyncBackend,
    status: (text, marks) => { if (tela.current() === marks) note(text); },
    changed: marks => { if (tela.current() === marks) tela.refresh(); },
  };
  function marksFor(id, bits) {
    let marks = opened.get(id); if (!marks) opened.set(id, marks = createMarks(id, io));
    marks.load(bits); return marks;
  }
  const flushAll = () => [...opened.values()].map(m => m.flush());
  window.addEventListener('beforeunload', e => { if (saving || [...opened.values()].some(m => m.dirty())) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });

  function render() {
    $('rpSaved').innerHTML = [...list].sort((a, b) => b.createdAt - a.createdAt).map(e => `<article class="rp-card"><h3>${esc(e.name)}</h3><p>${nf(e.rows)} linhas, ${nf(e.products)} produtos<br>Salva em ${esc(new Date(e.createdAt).toLocaleString('pt-BR'))}${e.createdBy ? ' por ' + esc(e.createdBy) : ''}</p><div><button class="btn small" type="button" data-open="${esc(e.id)}">Abrir</button><button class="btn ghost danger small" type="button" data-delete="${esc(e.id)}" aria-label="Excluir ${esc(e.name)}">Excluir</button></div></article>`).join('');
    $('rpLibraryStatus').textContent = list.length ? '' : 'Nenhuma planilha salva ainda. Abra um arquivo e use Salvar planilha.';
  }
  async function load() {
    $('rpSaved').innerHTML = '<div class="rp-card rp-skeleton" aria-hidden="true"></div>';
    try { list = (await readIndex()).items; render(); }
    catch (_) { $('rpSaved').innerHTML = ''; $('rpLibraryStatus').textContent = 'Não foi possível buscar as planilhas salvas. Recarregue a página.'; }
  }

  const confirmWith = dialog => new Promise(ok => { dialog.returnValue = ''; dialog.addEventListener('close', () => ok(dialog.returnValue === 'ok'), { once: true }); dialog.showModal(); });
  // trava a tela enquanto envia ou baixa, para a planilha não ser trocada no meio
  const lock = on => { ['rpDrop', 'rpOpen', 'rpWork', 'rpLibrary'].forEach(id => { $(id).inert = on; }); };

  async function saveSheet() {
    const sheet = tela.snapshot();
    $('rpSaveName').value = sheet.name.replace(/\.xlsx$/i, '').slice(0, 100);
    if (!(await confirmWith($('rpSaveDialog'))) || saving) return; // saving: dois cliques seguidos não salvam duas vezes
    const name = $('rpSaveName').value.trim() || sheet.name, id = crypto.randomUUID(), sent = [];
    saving = true; lock(true); tela.say(''); note('Compactando a planilha');
    try {
      const { chunks } = await job({ op: 'pack', header: sheet.header, rows: sheet.rows });
      const size = chunks.reduce((n, c) => n + c.length, 0), used = (await readIndex()).items.reduce((n, e) => n + (e.size || 0), 0);
      if (used + size > LIMIT) throw new Error('o espaço das planilhas salvas acabou. Exclua uma antiga e tente de novo');
      const entry = { id, name, rows: sheet.rows.length, products: sheet.products, chunks: chunks.length, size, createdAt: Date.now(), createdBy: await myName() };
      for (let i = 0; i < chunks.length; i++) { note(`Enviando parte ${i + 1} de ${chunks.length}`); await create(keys(entry)[i], chunks[i]); sent.push(keys(entry)[i]); }
      const checked = tela.checkedRows();
      await create(CHECKS + id, R.toBits(checked)); sent.push(CHECKS + id); // mesmo vazio: é o sinal de que a planilha existe
      await changeIndex(items => [entry, ...items]);
      tela.share(marksFor(id, new Set(checked)));
      $('rpSave').hidden = true; note('Planilha salva para a equipe'); render();
    } catch (error) {
      // ponytail: fechar a aba no meio do envio deixa pedaços sem dono (fora da lista e do teto); se virar problema, gravar a entrada como incompleta antes de enviar
      await Promise.allSettled(sent.map(key => SyncBackend.remove(key))); // não deixa pedaços sem dono
      note(''); tela.say('Não foi possível salvar a planilha: ' + error.message, true);
    } finally { saving = false; lock(false); }
  }

  async function openSheet(id) {
    const entry = list.find(e => e.id === id); if (!entry) return;
    lock(true); tela.say(''); $('rpLibraryStatus').textContent = 'Abrindo ' + entry.name;
    try {
      await opened.get(id)?.flush(); // a gravação em andamento entra antes da releitura
      const parts = await Promise.all(keys(entry).map(key => SyncBackend.get(key)));
      if (parts.some(p => !p.v)) throw new Error('o conteúdo não foi encontrado');
      const data = await job({ op: 'unpack', chunks: parts.map(p => p.v) });
      let checks = await SyncBackend.get(CHECKS + id); // lido por último, logo antes de usar, para não ficar velho
      if (!checks.updated_at) { // sem o documento: planilha excluída por outra pessoa, ou salva antes de ele existir
        if (!(await readIndex()).items.some(e => e.id === id)) throw new Error('esta planilha foi excluída por outra pessoa');
        await SyncBackend.put(CHECKS + id, '', 0); checks = { v: '' };
      }
      tela.open(data, entry.name, marksFor(id, R.fromBits(checks.v)));
      note('Planilha salva para a equipe, checks em dia'); $('rpLibraryStatus').textContent = '';
    } catch (error) { load(); tela.say('Não foi possível abrir a planilha: ' + error.message, true); }
    finally { lock(false); }
  }

  async function deleteSheet(id) {
    const entry = list.find(e => e.id === id); if (!entry) return;
    $('rpDeleteText').textContent = `"${entry.name}" e os checks dela serão excluídos para toda a equipe. Não dá para desfazer.`;
    if (!(await confirmWith($('rpDeleteDialog')))) return;
    lock(true);
    try {
      await changeIndex(items => items.filter(e => e.id !== id)); render();
      opened.get(id)?.stop(); opened.delete(id);
      await Promise.allSettled([...keys(entry), CHECKS + id].map(key => SyncBackend.remove(key)));
    } catch (error) { tela.say('Não foi possível excluir a planilha: ' + error.message, true); }
    finally { lock(false); }
  }

  // a lista aparece sem planilha na tela; com uma aberta, aparecem os botões de salvar e voltar
  document.addEventListener('rp-estado', () => {
    const isOpen = tela.isOpen(), marks = tela.current();
    $('rpLibrary').hidden = isOpen || tela.isReading();
    $('rpOpen').hidden = !isOpen || tela.isReading(); // salvar durante a leitura de outro arquivo misturaria as duas
    if (!saving) { $('rpSave').hidden = !!marks; if (isOpen && !marks) note('Planilha ainda não salva: os checks valem só neste navegador'); }
  });
  $('rpSaved').addEventListener('click', e => {
    const { open: toOpen, delete: toDelete } = e.target.dataset;
    if (toOpen) openSheet(toOpen); else if (toDelete) deleteSheet(toDelete);
  });
  $('rpSave').addEventListener('click', saveSheet);
  $('rpSaveDialog').querySelector('[data-cancel]').addEventListener('click', () => $('rpSaveDialog').close('cancel'));
  $('rpBack').addEventListener('click', () => { flushAll(); tela.close(); load(); });
  load();
})();
