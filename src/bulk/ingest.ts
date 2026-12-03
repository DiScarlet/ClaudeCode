export type Table = { headers: string[]; rows: string[][]; format: "csv" | "xlsx" };

export function parseCsv(text: string): Table {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.slice(0, clean.indexOf("\n") + 1 || undefined);
  const delimiter = [";", ",", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()));
  return { headers: (nonEmpty[0] ?? []).map((h) => h.trim()), rows: nonEmpty.slice(1).map((r) => r.map((c) => c.trim())), format: "csv" };
}

function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("Not a valid .xlsx file (zip directory not found)");
  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) throw new Error("Corrupt .xlsx central directory");
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const data = bytes.subarray(start, start + compressedSize);
    files.set(name, method === 8 ? Bun.inflateSync(data) : data);
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const xmlText = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+);/g, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(Number(e.slice(1))) : ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e],
  );

const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function parseXlsx(bytes: Uint8Array): Table {
  const files = unzip(bytes);
  const read = (name: string) => (files.has(name) ? new TextDecoder().decode(files.get(name)) : "");
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")),
  );
  const rels = read("xl/_rels/workbook.xml.rels");
  const firstSheetRel = read("xl/workbook.xml").match(/<sheet[^>]*r:id="([^"]+)"/)?.[1];
  const target = firstSheetRel && rels.match(new RegExp(`Id="${firstSheetRel}"[^>]*Target="([^"]+)"`))?.[1];
  const sheetPath = target ? `xl/${target.replace(/^\/?xl\//, "")}` : [...files.keys()].filter((k) => k.startsWith("xl/worksheets/sheet")).sort()[0];
  const sheet = read(sheetPath);
  if (!sheet) throw new Error("The .xlsx file has no worksheet");
  const grid: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of rowMatch[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/t="([^"]+)"/)?.[1];
      const body = c[2] ?? "";
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = type === "s" ? shared[Number(v)] : type === "inlineStr" ? xmlText(body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "") : v !== undefined ? xmlText(v) : "";
      row[ref ? colIndex(ref) : row.length] = value ?? "";
    }
    grid.push(Array.from(row, (x) => (x ?? "").trim()));
  }
  const nonEmpty = grid.filter((r) => r.some((c) => c));
  return { headers: nonEmpty[0] ?? [], rows: nonEmpty.slice(1), format: "xlsx" };
}

export function parseUpload(filename: string, bytes: Uint8Array): Table {
  if (/\.xlsx$/i.test(filename) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return parseXlsx(bytes);
  if (/\.xls$/i.test(filename)) throw new Error("Old .xls files aren't supported; save as .xlsx or .csv");
  return parseCsv(new TextDecoder().decode(bytes));
}
