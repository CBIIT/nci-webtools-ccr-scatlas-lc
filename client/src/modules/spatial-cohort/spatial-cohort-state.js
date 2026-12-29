import {
  createResource,
  createResourceFamily,
  fromResources,
} from "../../services/resource";
import { createStore } from "../../services/store";
import { query } from "../../services/query";

// State factory for a spatial cohort page. Each cohort calls this once at
// module scope with its config and renders <SpatialCohortPage state={...}> —
// the returned bundle carries every store and resource the composed components
// need, separate per cohort.
//
// config:
//   id              unique cohort id, e.g. "tigerlc"
//   title           plots heading, e.g. "TIGER-LC iCCA"
//   tables          { cells, stats, statsTable } DuckDB table names
//   cellTypeColors  { [type]: color } for the cell-type plot/legend
//   statsTableTypes cell types (display order) for the statistics table columns
//   defaultGene     the always-active default feature (clearing snaps back)
//   featureNoun     what the cohort measures, for the page's wording: "gene"
//                   (the default) or "protein" (the proteomics cohorts). Only
//                   the wording changes — the keys here stay `gene`-named.
//   fetch           "full"  — download the whole cells table once (small cohorts)
//                   "perSample" — fetch each sample's cells on demand via the
//                   API's sample filter (large cohorts; requires `samples`)
//   samples         known sample ids (required for perSample; null = derive
//                   from the fetched cells)
//   defaultSelectedSamples  the Samples filter's initial selection (client
//                   feedback: one representative sample per cohort). Cuts
//                   render cost everywhere; on full-fetch cohorts the whole
//                   cells table still downloads. null/absent = all samples.
//   renderer        Plotly trace type: "scatter" (SVG) or "scattergl" (WebGL)
//   units           coordinate unit for the axis labels (default "mm"; CODEX
//                   drops ship pixel coordinates — "px")
//   mountMargin / unmountMargin   lazy-mount hysteresis distances
//   maxLiveRows     hard cap on simultaneously mounted rows (WebGL cohorts —
//                   a pixel margin scales with viewport height, a cap does not)
//   sampleCacheSize how many samples' records to keep (perSample). Covering the
//                   live rows is NOT the goal — a mounted row holds its own
//                   reference and hands it to fetchSampleFeature, so nothing on
//                   screen depends on the cache. It buys cheap scroll-back, and
//                   trades directly against the footprint this mode exists to
//                   bound, so it belongs well under the cohort's sample count.
const META_COLUMNS = "x,y,type,sample,cell_id";

// Bounded promise cache for the perSample fetchers. A resource family
// (createResourceFamily) cannot do this job: it keeps every key, so every
// sample a user scrolled past would be retained for the life of the page —
// the whole-table footprint that perSample fetching exists to avoid. An
// insertion-ordered Map gives LRU for free: re-reading a key re-inserts it at
// the end, and the oldest key is always the first one out.
function createLruCache(maxSize) {
  const entries = new Map();
  return function load(key, fetcher) {
    if (entries.has(key)) {
      const hit = entries.get(key);
      entries.delete(key);
      entries.set(key, hit);
      return hit;
    }
    const pending = fetcher();
    entries.set(key, pending);
    // a failed fetch must not be cached — the row retries on its next remount.
    // Only drop the entry if it is still THIS promise: a slow rejection can
    // land long after its key was evicted and re-fetched, and must not take
    // the newer successful entry down with it.
    pending.catch(() => {
      if (entries.get(key) === pending) entries.delete(key);
    });
    while (entries.size > maxSize) entries.delete(entries.keys().next().value);
    return pending;
  };
}

export function createSpatialCohortState(config) {
  const { tables } = config;

  // The full cells table: coords/types/samples for every cell. Only used in
  // "full" fetch mode — in perSample mode nothing may depend on it (it would
  // pull millions of rows).
  const cellsQuery = createResource(() =>
    query("/api/query", { table: tables.cells, columns: META_COLUMNS }),
  );

  // One sample's cells (perSample mode), fetched on demand and retained only
  // by the LRU below — rows drop their own reference when they scroll out of
  // the mount window, so the page never holds every sample at once. The cache
  // exists for cheap scroll-back, NOT for correctness: a live row holds its own
  // reference, so the budget can stay well under the cohort's sample count.
  const cacheSize = config.sampleCacheSize ?? 6;
  const loadSampleCells = createLruCache(cacheSize);
  const fetchSampleCells = (sample) =>
    loadSampleCells(sample, () =>
      query("/api/query", {
        table: tables.cells,
        columns: META_COLUMNS,
        sample,
      }),
    );

  // The sample id list drives the row list and the Samples filter. Configured
  // cohorts (perSample) list them statically; otherwise derive from the cells.
  const samplesQuery = createResource(
    () =>
      config.samples ??
      fromResources([cellsQuery], (cells) =>
        [...new Set(cells.map((c) => c.sample))].sort(),
      )(),
  );

  // Our computed per-gene stats — source of the known-genes list.
  const cellsStatsQuery = createResource(() =>
    query("/api/query", {
      table: tables.stats,
      columns: "gene,count,mean,percent",
    }),
  );

  // The client-provided per-cell-type statistics table (verbatim columns:
  // Feature + MeanExpression_<type> + PercentageExpression_<type>). Display
  // source for the statistics table below the plots.
  const statsTableQuery = createResource(() =>
    query("/api/query", {
      table: tables.statsTable,
      columns: [
        "Feature",
        ...config.statsTableTypes.map((t) => `MeanExpression_${t}`),
        ...config.statsTableTypes.map((t) => `PercentageExpression_${t}`),
      ].join(","),
    }),
  );

  // Color-by-feature: a "feature" is one or more genes (a single gene, or a
  // gene set). Fetches ONLY the feature's gene columns (keyed by cell_id) and
  // joins them onto the already-cached cells, so the base records never
  // re-download when the gene selection changes. Adds a per-cell `__value` =
  // mean across the genes. Keyed by a comma-joined gene list so it is cached
  // per feature. Empty list -> no rows.
  const joinFeature = (cells, rows, genes) => {
    const values = new Map();
    for (const r of rows) {
      let sum = 0;
      for (const g of genes) sum += +r[g] || 0;
      values.set(r.cell_id, sum / genes.length);
    }
    return cells.map((c) => ({ ...c, __value: values.get(c.cell_id) ?? 0 }));
  };

  // Full-mode variant: joins onto the whole cells table.
  const featureExpressionQuery = createResourceFamily((genesKey) => {
    if (!genesKey) return [];
    return cellsQuery.load().then(async (cells) => {
      const genes = genesKey.split(",");
      const rows = await query("/api/query", {
        table: tables.cells,
        columns: `cell_id,${genes.join(",")}`,
      });
      return joinFeature(cells, rows, genes);
    });
  });

  // perSample-mode variant: fetches and joins one sample's expression only,
  // keyed by sample + gene list. `cells` is the caller's already-loaded records
  // for this sample; passing them keeps the two caches independent, which is
  // what lets both stay small. Deriving the cells here instead would make the
  // cells budget a correctness constraint — it would have to outnumber the
  // live rows or a gene change would re-download cells the rows are still
  // displaying. Falls back to the cells cache for a row that has not resolved
  // its own copy yet (the row's fetch is already in flight under the same key,
  // so this shares that promise rather than issuing a second query).
  //
  // Sized to match the cells budget rather than under it. Its entries ARE a
  // second full copy of the records (joinFeature rebuilds each cell), but an
  // entry for a live row is the same array that row already holds, so the
  // marginal cost is only the recently-departed rows — and undersizing it
  // meant a scroll-back re-queried and re-joined every sample, which is the
  // work the cache exists to skip.
  const loadSampleFeature = createLruCache(cacheSize);
  const fetchSampleFeature = (sample, genesKey, cells) => {
    if (!genesKey) return Promise.resolve([]); // as featureExpressionQuery
    return loadSampleFeature(`${sample}\u0000${genesKey}`, async () => {
      const genes = genesKey.split(",");
      const [baseCells, rows] = await Promise.all([
        cells ?? fetchSampleCells(sample),
        query("/api/query", {
          table: tables.cells,
          columns: `cell_id,${genes.join(",")}`,
          sample,
        }),
      ]);
      return joinFeature(baseCells, rows, genes);
    });
  };

  // activeFeature: what colors the expression (right) plots —
  // { kind: "gene" | "set", label, genes: [...] }. A single gene is a 1-gene
  // feature; a set may carry a toggled subset (genes ⊆ the set, setSize = full
  // size). The cohort's default gene is always active when nothing is selected
  // — activeFeature is never null in practice.
  // samples: null = all samples selected (default); otherwise an array of ids.
  const defaultPlotOptions = {
    size: 4,
    opacity: 0.8,
    activeFeature: {
      kind: "gene",
      label: config.defaultGene,
      genes: [config.defaultGene],
    },
    samples: config.defaultSelectedSamples ?? null,
    // which zoom tool is live — false: Square Zoom (the box is held square
    // while dragging); true: Rectangle Zoom (any rectangle; the view settles
    // on the square around it and shows only the cells it enclosed)
    freeZoom: false,
  };

  // The atom's actual default: the configured default samples validated
  // against the real id list — a stale id (e.g. a future data drop renaming
  // a sample) falls back to all samples instead of silently rendering an
  // empty page. Reset reads this too (see SpatialCohortPlotOptions).
  const defaultOptionsQuery = createResource(() => {
    if (!defaultPlotOptions.samples) return { ...defaultPlotOptions };
    return fromResources([samplesQuery], (allSamples) => {
      const known = new Set(allSamples);
      let samples = defaultPlotOptions.samples.filter((s) => known.has(s));
      if (!samples.length) samples = null;
      return { ...defaultPlotOptions, samples };
    })();
  });
  // starts as the validated defaults (readers suspend until they're known)
  const plotOptionsState = createStore(defaultOptionsQuery);

  // Gene sets are session-only (kept in memory): an array of
  // { id, name, genes: [] }. They survive in-app navigation but are lost on a
  // full refresh (same as the cellxgene reference). No caps on sets or genes.
  const geneSetsState = createStore([]);

  return {
    config,
    cellsQuery,
    fetchSampleCells,
    samplesQuery,
    cellsStatsQuery,
    statsTableQuery,
    featureExpressionQuery,
    fetchSampleFeature,
    defaultPlotOptions,
    defaultOptionsQuery,
    plotOptionsState,
    geneSetsState,
  };
}
