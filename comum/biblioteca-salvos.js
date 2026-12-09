/**
 * Biblioteca de trabalhos salvos, igual para os geradores ("Já criados"): lista de cards com Abrir e menu (Renomear, Duplicar, Excluir),
 * mais salvar, abrir e excluir na camada de sincronização (SyncBackend, portalStore). Modelo do Consolidado.
 *
 *   const lib = SavedLibrary.create({ indexKey: 'cartoes-index-v1', itemKey: id => 'cartoes-v1-' + id });
 *   SavedLibrary.mount(el, lib, { noun: 'lote', meta: entry => ['12 cartões'], onOpen: (id, entry) => ... });
 *
 * Documentos: um índice (lista: id, título, quantidade, autor e datas) e um documento por trabalho. O .xlsx bruto nunca é guardado.
 * Regras: gravação com a mesma revisão otimista do portal (conflito avisa em vez de sobrescrever); documento até ~850 mil caracteres
 * (o Firestore aceita ~1 MiB).
 */
(function (global) {
  'use strict';
  const LIMIT = 850000;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const fold = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const KEBAB = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>';

  // Nome de quem está salvando (perfil, depois e-mail); sem resposta em 3 s, segue sem nome
  let myName = '';
  async function whoAmI() {
    if (myName) return myName;
    try {
      const gateway = global.PortalFirebase || await Promise.race([new Promise(resolve => addEventListener('portal-firebase-ready', () => resolve(global.PortalFirebase), { once: true })), new Promise(resolve => setTimeout(resolve, 3000))]);
      const context = gateway && await gateway.currentContext(), profile = (context && context.profile) || {};
      myName = profile.name || profile.displayName || (context && context.user.email) || '';
    } catch (_) { /* sem nome: o card só não mostra "por …" */ }
    return myName;
  }

  function create({ indexKey, itemKey }) {
    const readIndex = async () => { const record = await SyncBackend.get(indexKey); return { items: Array.isArray(record.v) ? record.v : [], version: record.updated_at || 0 }; };
    // muda a lista por cima da versão mais nova; se alguém gravar no meio, tenta de novo
    async function changeIndex(change) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { items, version } = await readIndex(), next = change(items).sort((a, b) => b.updatedAt - a.updatedAt);
        if (!(await SyncBackend.put(indexKey, next, version)).conflict) return next;
      }
      throw new Error('A lista foi alterada por outra pessoa. Tente de novo.');
    }
    const library = {
      list: async () => (await readIndex()).items,
      // devolve { data, version }; a versão volta em save() para detectar edição de outra pessoa
      async read(id) {
        const record = await SyncBackend.get(itemKey(id));
        if (!record.v) throw new Error('O conteúdo não foi encontrado. Pode ter sido excluído por outra pessoa.');
        return { data: record.v, version: record.updated_at || 0 };
      },
      // { id (vazio = novo), title, count, payload, version, extra } -> { id, version, entry }
      async save({ id, title, count, payload, version, extra }) {
        if (new TextEncoder().encode(JSON.stringify(payload)).length > LIMIT) throw new Error('Este trabalho ficou grande demais para ser salvo.');
        const now = Date.now(), key = id || crypto.randomUUID(), by = await whoAmI();
        const result = await SyncBackend.put(itemKey(key), payload, id ? version || 0 : 0);
        if (result.conflict) throw Object.assign(new Error('Este trabalho foi alterado ou excluído em outra sessão.'), { conflict: true });
        let entry;
        try { await changeIndex(items => { const old = items.find(item => item.id === key); entry = { ...(old || {}), ...(extra || {}), id: key, title, count, createdAt: (old && old.createdAt) || now, updatedAt: now, updatedBy: by }; return [JSON.parse(JSON.stringify(entry)), ...items.filter(item => item.id !== key)]; }); } /* o Firestore recusa valor undefined */
        catch (error) {
          if (!id) { await SyncBackend.remove(itemKey(key)).catch(() => {}); throw error; } // não deixa documento órfão fora da lista
          entry = { ...(extra || {}), id: key, title, count, updatedAt: now, updatedBy: by }; // o conteúdo já está na versão nova: devolve a versão para o próximo salvamento não dar falso conflito; a lista se corrige no próximo salvamento
        }
        return { id: key, version: result.updated_at || 0, entry };
      },
      async rename(id, title) { await changeIndex(items => items.map(item => item.id === id ? { ...item, title } : item)); },
      async duplicate(id, title) {
        const { data } = await library.read(id), entry = (await library.list()).find(item => item.id === id) || {};
        return library.save({ title, count: entry.count, payload: data && typeof data === 'object' && 'title' in data ? { ...data, title } : data, extra: { ...entry, id: undefined } });
      },
      async remove(id) { await changeIndex(items => items.filter(item => item.id !== id)); await SyncBackend.remove(itemKey(id)); }
    };
    return library;
  }

  // ---- janelas (no lugar de confirm() e prompt() do navegador) ----
  function dialogFor(kind, html) {
    let dialog = document.getElementById('sl-' + kind);
    if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'sl-' + kind; dialog.className = 'sl-dialog'; document.body.appendChild(dialog); }
    dialog.innerHTML = '<form method="dialog">' + html + '</form>';
    return dialog;
  }
  const show = dialog => new Promise(resolve => { dialog.returnValue = ''; dialog.onclose = () => resolve(dialog.returnValue === 'ok'); dialog.showModal(); });
  // confirmação: resolve true só se a pessoa confirmar (Esc, × e Cancelar resolvem false)
  function ask({ title, text = '', ok = 'Continuar', cancel = 'Cancelar', danger = false }) {
    const dialog = dialogFor('ask', '<h2>' + esc(title) + '</h2>' + (text ? '<p>' + esc(text) + '</p>' : '') + '<div class="sl-actions"><button type="button" class="btn ghost" data-cancel>' + esc(cancel) + '</button><button class="btn' + (danger ? ' ghost danger' : '') + '" value="ok">' + esc(ok) + '</button></div>');
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close('cancel');
    const done = show(dialog); dialog.querySelector(danger ? '[data-cancel]' : '[value=ok]').focus(); return done;
  }
  // pede um nome: resolve o texto digitado ou null
  async function promptName({ title, text = '', label = 'Nome', value = '', ok = 'Salvar' }) {
    const dialog = dialogFor('name', '<h2>' + esc(title) + '</h2>' + (text ? '<p>' + esc(text) + '</p>' : '') + '<label>' + esc(label) + '<input maxlength="100" required autocomplete="off"></label><div class="sl-actions"><button type="button" class="btn ghost" data-cancel>Cancelar</button><button class="btn" value="ok">' + esc(ok) + '</button></div>');
    const input = dialog.querySelector('input'); input.value = value; dialog.querySelector('[data-cancel]').onclick = () => dialog.close('cancel');
    const done = show(dialog); input.select(); return (await done) && input.value.trim() ? input.value.trim() : null;
  }

  // ---- menu ⋮ do card ----
  let menu = null;
  function closeMenu() { if (!menu) return; menu.remove(); menu = null; document.removeEventListener('pointerdown', onOutside, true); document.removeEventListener('keydown', onKey, true); removeEventListener('scroll', closeMenu, true); removeEventListener('resize', closeMenu); }
  const onOutside = event => { if (menu && !menu.contains(event.target)) closeMenu(); };
  const onKey = event => { if (event.key === 'Escape') closeMenu(); };
  function openMenu(button, entries) {
    const same = menu && menu.dataset.for === button.dataset.menu; closeMenu(); if (same) return;
    menu = document.createElement('div'); menu.className = 'sl-menu'; menu.setAttribute('role', 'menu'); menu.dataset.for = button.dataset.menu;
    menu.innerHTML = entries.map((entry, i) => '<button type="button" role="menuitem" class="sl-menu-item' + (entry.danger ? ' danger' : '') + '" data-i="' + i + '">' + esc(entry.label) + '</button>').join('');
    menu.onclick = event => { const target = event.target.closest('.sl-menu-item'); if (!target) return; const entry = entries[+target.dataset.i]; closeMenu(); entry.run(); };
    document.body.appendChild(menu);
    const box = button.getBoundingClientRect(), width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - width - 8, box.right - width)) + 'px';
    menu.style.top = (box.bottom + 6 + height > innerHeight - 8 ? Math.max(8, box.top - height - 6) : box.bottom + 6) + 'px';
    document.addEventListener('pointerdown', onOutside, true); document.addEventListener('keydown', onKey, true); addEventListener('scroll', closeMenu, true); addEventListener('resize', closeMenu);
    menu.querySelector('.sl-menu-item').focus();
  }

  /**
   * Desenha a lista dentro de `root`. opts: { noun (ex.: 'lote'), meta(entry) -> lista de textos, onOpen(id, entry), toast(texto),
   * emptyText }. Devolve { reload(), items() }.
   */
  function mount(root, library, opts) {
    const noun = opts.noun || 'trabalho', say = opts.toast || (() => { });
    let items = [], query = '';
    root.classList.add('sl-root');
    const skeleton = () => { root.innerHTML = '<div class="sl-grid" aria-hidden="true"><div class="sl-card sl-skeleton"></div></div>'; };
    function render() {
      root.hidden = false;
      const list = items.filter(item => fold(item.title).includes(fold(query)));
      root.innerHTML = (items.length > 5 ? '<div class="sl-tools"><input type="search" class="sl-search" placeholder="Buscar ' + esc(noun) + '…" aria-label="Buscar ' + esc(noun) + '"></div>' : '')
        + (list.length ? '<div class="sl-grid">' + list.map(item => '<article class="sl-card"><button type="button" class="sl-kebab" data-menu="' + esc(item.id) + '" aria-haspopup="menu" aria-label="Mais ações de ' + esc(item.title) + '" title="Mais ações">' + KEBAB + '</button><h3>' + esc(item.title) + '</h3><div class="sl-meta">'
          + (opts.meta ? opts.meta(item) : []).map(line => '<span>' + esc(line) + '</span>').join('') + '<span>Atualizado em ' + esc(new Date(item.updatedAt).toLocaleString('pt-BR')) + (item.updatedBy ? ' por ' + esc(item.updatedBy) : '') + '</span></div><div class="sl-open"><button type="button" class="btn small" data-open="' + esc(item.id) + '">Abrir</button></div></article>').join('') + '</div>'
          : '<p class="sl-empty">' + (items.length ? 'Nenhum ' + esc(noun) + ' encontrado para essa busca.' : esc(opts.emptyText || 'Nada salvo ainda.')) + '</p>');
      const search = root.querySelector('.sl-search');
      if (search) { search.value = query; search.oninput = () => { query = search.value; render(); const again = root.querySelector('.sl-search'); again.focus(); again.setSelectionRange(query.length, query.length); }; }
      root.querySelectorAll('[data-open]').forEach(button => button.onclick = () => opts.onOpen(button.dataset.open, items.find(item => item.id === button.dataset.open)));
      root.querySelectorAll('[data-menu]').forEach(button => button.onclick = () => {
        const id = button.dataset.menu, entry = items.find(item => item.id === id);
        openMenu(button, [{ label: 'Renomear', run: () => rename(entry) }, { label: 'Duplicar', run: () => duplicate(entry) }, { label: 'Excluir', danger: true, run: () => remove(entry) }]);
      });
    }
    async function reload() {
      skeleton();
      try { items = await library.list(); render(); }
      catch (_) { items = []; root.innerHTML = '<p class="sl-empty">Não foi possível buscar os ' + esc(noun) + 's salvos. Recarregue a página.</p>'; }
    }
    async function rename(entry) {
      const title = await promptName({ title: 'Renomear ' + noun, value: entry.title, ok: 'Renomear' }); if (!title || title === entry.title) return;
      try { await library.rename(entry.id, title); await reload(); say('Renomeado.'); } catch (error) { say(error.message || 'Não foi possível renomear.'); }
    }
    async function duplicate(entry) {
      try { const copy = await library.duplicate(entry.id, (entry.title + ' (cópia)').slice(0, 100)); await reload(); say('Duplicado: “' + copy.entry.title + '”.'); } catch (error) { say(error.message || 'Não foi possível duplicar.'); }
    }
    async function remove(entry) {
      if (!(await ask({ title: 'Excluir ' + noun + '?', text: '“' + entry.title + '” será excluído para toda a equipe. Esta ação não pode ser desfeita.', ok: 'Excluir', danger: true }))) return;
      try { await library.remove(entry.id); await reload(); say('Excluído.'); if (opts.onRemoved) opts.onRemoved(entry.id); } catch (error) { say(error.message || 'Não foi possível excluir.'); }
    }
    reload();
    return { reload, items: () => items };
  }

  global.SavedLibrary = { create, mount, ask, promptName, whoAmI };
})(window);
