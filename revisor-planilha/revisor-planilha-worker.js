/* Worker do Revisor de Planilha: lê e grava o .xlsx, e compacta e abre as planilhas salvas, fora da tela principal
   (a planilha do catálogo passa de 240 mil linhas). */
importScripts('../vendor/xlsx.full.min.js');
const STEP = 675000; // bytes por pedaço: múltiplo de 3, vira 900 mil caracteres em base64 (um documento do Firestore aceita ~1 MiB)
const base64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
const unbase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
self.onmessage = async ev => {
  const { op, buffer, aoa, widths, header, rows, chunks } = ev.data;
  try {
    if (op === 'read') {
      const wb = XLSX.read(buffer, { type: 'array', dense: true, cellNF: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      // data vira texto dd/mm/aaaa: sem isso aparece e é exportada como número de série (45000)
      (ws['!data'] || []).forEach(row => row && row.forEach(c => { if (c && c.t === 'n' && c.z && XLSX.SSF.is_date(c.z)) { c.v = XLSX.SSF.format(c.v < 1 ? 'hh:mm' : c.v % 1 ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy', c.v); c.t = 's'; delete c.z; delete c.w; } }));
      const all = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      self.postMessage({ op, sheet: wb.SheetNames[0], header: all[0] || [], rows: all.slice(1) });
    } else if (op === 'write') {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = widths.map(wch => ({ wch }));
      ws['!autofilter'] = { ref: ws['!ref'] };
      XLSX.utils.book_append_sheet(wb, ws, 'Revisão');
      const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true });
      self.postMessage({ op, out }, [out]);
    } else if (op === 'pack') { // planilha salva: JSON compactado, em pedaços
      const zip = new Blob([JSON.stringify({ header, rows })]).stream().pipeThrough(new CompressionStream('gzip'));
      const bytes = new Uint8Array(await new Response(zip).arrayBuffer()), out = [];
      for (let i = 0; i < bytes.length; i += STEP) out.push(base64(bytes.subarray(i, i + STEP)));
      self.postMessage({ op, chunks: out });
    } else if (op === 'unpack') {
      const json = new Blob(chunks.map(unbase64)).stream().pipeThrough(new DecompressionStream('gzip'));
      const data = await new Response(json).json();
      self.postMessage({ op, header: data.header, rows: data.rows });
    }
  } catch (e) { self.postMessage({ op, error: String(e && e.message || e) }); }
};
