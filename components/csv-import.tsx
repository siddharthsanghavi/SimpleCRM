'use client';

import { useState } from 'react';
import Papa from 'papaparse';

type Row = Record<string, string>;
type Duplicate = { name: string; reason: string; existing: string };
type Result = {
  created: number;
  skipped: number;
  errors: string[];
  duplicates?: Duplicate[];
} | null;
type DryRun = {
  wouldCreate: number;
  duplicateCount: number;
  skipped: number;
  duplicates: Duplicate[];
  errors: string[];
} | null;

const COMPANY_COLUMNS =
  'name, type, city, region, country, address, phone, website, industry, employees, capabilities, status, interest, notes';
const CONTACT_COLUMNS = 'first_name, last_name, email, phone, title, company, notes';

// The server takes 2,000 rows a request, so a bigger file goes up in batches,
// one after another: each batch then sees the companies the last one added.
const BATCH = 2000;
const MAX_FILE_ROWS = 50000;

type Totals = Record<string, number | string[] | Duplicate[] | boolean | undefined>;

async function postInBatches(body: Record<string, unknown>, rows: Row[], onBatch: (done: number) => void) {
  const total: Totals = {};
  for (let i = 0; i < rows.length; i += BATCH) {
    const response = await fetch('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, rows: rows.slice(i, i + BATCH) }),
    });
    const json = await response.json();
    if (!response.ok) {
      const before = i ? ` (rows 1–${i} went through)` : '';
      return { ok: false as const, error: `${json.error}${before}` };
    }
    for (const [k, v] of Object.entries(json as Totals)) {
      if (typeof v === 'number') total[k] = ((total[k] as number) ?? 0) + v;
      else if (Array.isArray(v)) total[k] = [...((total[k] as unknown[]) ?? []), ...v].slice(0, 50) as string[];
      else total[k] = v;
    }
    onBatch(Math.min(i + BATCH, rows.length));
  }
  return { ok: true as const, json: total };
}

export function CsvImport() {
  const [table, setTable] = useState<'companies' | 'contacts'>('companies');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [review, setReview] = useState<DryRun>(null);
  // Names the importer has looked at and decided to add anyway.
  const [keepAnyway, setKeepAnyway] = useState<string[]>([]);
  const [parseError, setParseError] = useState('');
  const [progress, setProgress] = useState('');

  const normalize = (h: string) => h.trim().toLowerCase().replace(/\s+/g, '_');

  async function handleFile(file: File) {
    setResult(null);
    setParseError('');

    // Excel: the first sheet, first row as headers. Loaded on demand so the
    // parser only ships to someone who actually picks a spreadsheet.
    if (/\.xlsx$/i.test(file.name)) {
      try {
        const { readSheet } = await import('read-excel-file/browser');
        const [head = [], ...body] = await readSheet(file);
        const keys = head.map((h) => normalize(String(h ?? '')));
        const cell = (v: unknown) =>
          v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim();
        setRows(
          body
            .filter((r) => r.some((v) => cell(v) !== ''))
            .map((r) => Object.fromEntries(keys.map((k, i) => [k, cell(r[i])]).filter(([k]) => k))),
        );
      } catch (e) {
        setParseError(`Could not read that spreadsheet: ${(e as Error).message}`);
        setRows([]);
      }
      return;
    }

    Papa.parse<Row>(file, {
      header: true,
      skipEmptyLines: true,
      // Normalize headers so "First Name" and "first_name" both land correctly.
      transformHeader: normalize,
      complete: ({ data, errors }) => {
        if (errors.length > 0) setParseError(errors[0].message);
        if (data.length > MAX_FILE_ROWS) {
          setParseError(`That file has ${data.length.toLocaleString()} rows; split it under ${MAX_FILE_ROWS.toLocaleString()}.`);
          setRows([]);
          return;
        }
        setRows(data);
      },
    });
  }

  /**
   * Look before importing.
   *
   * A dry run reports what would happen without writing anything, so probable
   * duplicates get a decision rather than a silent skip. Contacts go straight
   * through: they have no equivalent notion of a near match, and a person with
   * the same name at a different company is a different person.
   */
  async function check() {
    setBusy(true);
    setResult(null);
    setReview(null);
    setKeepAnyway([]);

    if (table === 'contacts') {
      await upload([]);
      return;
    }

    const sent = await postInBatches({ table, dryRun: true }, rows, (n) =>
      setProgress(`Checked ${n.toLocaleString()} of ${rows.length.toLocaleString()}…`),
    );
    setBusy(false);
    setProgress('');

    if (!sent.ok) {
      setResult({ created: 0, skipped: 0, errors: [sent.error] });
      return;
    }
    const json = sent.json as unknown as NonNullable<DryRun>;

    if ((json.duplicates ?? []).length === 0) {
      await upload([]);
      return;
    }

    setReview(json as DryRun);
  }

  async function upload(force: string[]) {
    setBusy(true);
    setResult(null);

    const sent = await postInBatches({ table, force }, rows, (n) =>
      setProgress(`Imported ${n.toLocaleString()} of ${rows.length.toLocaleString()}…`),
    );
    setResult(
      sent.ok
        ? (sent.json as unknown as NonNullable<Result>)
        : { created: 0, skipped: 0, errors: [sent.error] },
    );
    setBusy(false);
    setProgress('');
    setReview(null);
    if (sent.ok) {
      setRows([]);
      setKeepAnyway([]);
    }
  }

  const preview = rows.slice(0, 5);
  const headers = preview.length > 0 ? Object.keys(preview[0]) : [];

  return (
    <section className="card p-6">
      <h2 className="text-sm font-semibold">Import CSV or Excel</h2>

      <div className="mt-4 flex gap-2">
        {(['companies', 'contacts'] as const).map((t) => (
          <button
            key={t}
            onClick={() => {
              setTable(t);
              setRows([]);
              setResult(null);
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
              table === t ? 'bg-ink text-white' : 'bg-black/[0.05] text-black/60 hover:bg-black/10'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <p className="mt-3 text-xs text-black/50">
        Recognised columns: <code>{table === 'companies' ? COMPANY_COLUMNS : CONTACT_COLUMNS}</code>.
        Extra columns are ignored.
        {table === 'companies'
          ? ' Companies whose name is already in the CRM are skipped, so re-importing tops up rather than duplicates. Address, city, region and country become the company’s primary location; add any further sites from its own page.'
          : ' A "company" column matches on name and links the contact.'}
      </p>

      <input
        type="file"
        accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
        className="mt-4 block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-ink
                   file:px-3 file:py-2 file:text-sm file:font-medium file:text-white"
      />

      {parseError && <p className="mt-3 text-sm text-danger">{parseError}</p>}

      {preview.length > 0 && (
        <div className="mt-5 space-y-3">
          <p className="text-sm text-black/60">
            {rows.length} row{rows.length === 1 ? '' : 's'} ready — first {preview.length} shown.
          </p>

          <div className="overflow-x-auto rounded-md border border-black/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-black/[0.03]">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {preview.map((row, i) => (
                  <tr key={i}>
                    {headers.map((h) => (
                      <td key={h} className="max-w-[14rem] truncate px-3 py-2 text-black/65">
                        {row[h]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button onClick={check} className="btn-primary" disabled={busy}>
            {busy ? progress || 'Importing…' : `Import ${rows.length.toLocaleString()} ${table}`}
          </button>
        </div>
      )}

      {review && (
        <div className="mt-4 space-y-3 rounded-lg border border-warn/40 bg-warn/[0.06] p-4">
          <div>
            <h3 className="text-sm font-semibold">
              {review.duplicateCount} row{review.duplicateCount === 1 ? '' : 's'} look
              {review.duplicateCount === 1 ? 's' : ''} like something already here
            </h3>
            <p className="mt-1 text-xs text-black/55">
              {review.wouldCreate} would be added.
              {review.duplicateCount > review.duplicates.length &&
                ` The first ${review.duplicates.length} are listed below.`}{' '}
              Tick anything that is genuinely a different
              company — two sites of one firm, say — and it will be imported too.
            </p>
          </div>

          <ul className="max-h-56 space-y-1 overflow-auto text-xs">
            {review.duplicates.map((d) => (
              <li key={d.name} className="flex items-baseline gap-2">
                <input
                  type="checkbox"
                  id={`keep-${d.name}`}
                  checked={keepAnyway.includes(d.name)}
                  onChange={(e) =>
                    setKeepAnyway((list) =>
                      e.target.checked ? [...list, d.name] : list.filter((n) => n !== d.name),
                    )
                  }
                  className="mt-0.5 h-3.5 w-3.5 rounded border-black/25"
                />
                <label htmlFor={`keep-${d.name}`} className="min-w-0">
                  <span className="font-medium">{d.name}</span>
                  <span className="text-black/50"> — {d.reason} as </span>
                  <span className="font-medium">{d.existing}</span>
                </label>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => upload(keepAnyway)} className="btn-primary" disabled={busy}>
              {keepAnyway.length > 0
                ? `Import ${review.wouldCreate + keepAnyway.length}`
                : `Import ${review.wouldCreate}, skip the rest`}
            </button>
            <button type="button" onClick={() => setReview(null)} className="btn-ghost">
              Cancel
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="mt-4 rounded-md bg-black/[0.03] p-3 text-sm">
          <p className="font-medium">
            Imported {result.created}
            {result.skipped > 0 && ` · skipped ${result.skipped} already here`}
          </p>
          {result.errors.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-xs text-danger">
              {result.errors.slice(0, 5).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
