import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createSingleCellCohortState } from "./single-cell-cohort-state";
import SingleCellCohortPage from "./single-cell-cohort-page";

// Each gene's expression rows carry a value of their own, so the stub plot can
// tell which gene its colours came from and show it next to the title.
const GENE_VALUES = { EPCAM: 1, KRT19: 2, ALB: 3 };
const GENE_OF_VALUE = Object.fromEntries(
  Object.entries(GENE_VALUES).map(([gene, value]) => [value, gene]),
);

// plotly.js needs canvas/WebGL, which jsdom doesn't provide. The stub shows
// the figure's title and what its traces are coloured by.
vi.mock("react-plotly.js", () => ({
  default: ({ data, layout }) => {
    const color = data[0]?.marker?.color;
    const coloredBy = Array.isArray(color)
      ? GENE_OF_VALUE[color[0]]
      : "cell types";
    const title = layout.title.text
      .replace(/<br>.*$/, "")
      .replace(/<[^>]+>/g, "");
    return (
      <div data-testid="plot">
        <span data-testid="plot-title">{title}</span>
        <span data-testid="plot-colors">{coloredBy}</span>
      </div>
    );
  },
}));

const CELLS = [
  { x: 1, y: 1, type: "A" },
  { x: 2, y: 2, type: "B" },
];
const STATS = Object.keys(GENE_VALUES).map((gene) => ({
  gene,
  count: 1,
  mean: 1,
  percent: 50,
}));

// Cells and stats answer at once; each gene's expression request is held until
// the test releases it.
let held;
function mockApi() {
  held = new Map();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      const params = new URL(url, "http://localhost").searchParams;
      const columns = params.get("columns");
      const respond = (rows) => ({ ok: true, json: async () => rows });
      if (params.get("table") === "panel_stats") return respond(STATS);
      if (columns === "x,y,type") return respond(CELLS);
      const gene = columns.split(",")[3];
      const rows = CELLS.map((cell) => ({
        ...cell,
        [gene]: GENE_VALUES[gene],
      }));
      return new Promise((resolve) =>
        held.set(gene, () => resolve(respond(rows))),
      );
    }),
  );
}

async function release(gene) {
  await waitFor(() => expect(held.has(gene)).toBe(true));
  await act(async () => held.get(gene)());
}

function renderCohort() {
  const state = createSingleCellCohortState({
    id: "testCohort",
    countsTitle: "Cell Counts",
    defaultGene: null,
    panels: [
      {
        id: "panel",
        label: "Panel",
        countsLabel: "Panel",
        countsAria: "Panel",
        table: "panel_cells",
        statsTable: "panel_stats",
        colors: null,
        axes: { x: "t-SNE 1", y: "t-SNE 2" },
        initialRange: { x: [0, 3], y: [0, 3] },
        legend: { title: "Type", hint: "Click legend to show/hide types" },
      },
    ],
    tabs: null,
    countsColumns: ["panel"],
  });
  return render(<SingleCellCohortPage state={state} />);
}

async function pickGene(user, gene) {
  // the gene picker's input (downshift 6 puts the combobox role on its wrapper)
  const input = document.querySelector('input[name="gene"]');
  await user.click(input);
  await user.clear(input);
  await user.type(input, gene);
  await user.click(await screen.findByRole("option", { name: gene }));
}

// the plot's title and its colours, read together
function expectPlot(title, colors) {
  expect(screen.getByTestId("plot-title")).toHaveTextContent(title);
  expect(screen.getByTestId("plot-colors")).toHaveTextContent(colors);
}

beforeEach(() => {
  mockApi();
  // jsdom has no layout; the panel draws its plot once it has a width
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 800,
    height: 800,
    top: 0,
    left: 0,
    right: 800,
    bottom: 800,
    x: 0,
    y: 0,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("selecting, clearing and reselecting a gene keeps each plot paired with its label", async () => {
  const user = userEvent.setup();
  renderCohort();
  await screen.findByTestId("plot");
  expectPlot("Panel (n=2)", "cell types");

  // while EPCAM loads, the cell-type view stays, under its own title
  await pickGene(user, "EPCAM");
  expect(screen.getByText("Loading EPCAM…")).toBeInTheDocument();
  expectPlot("Panel (n=2)", "cell types");

  await release("EPCAM");
  await waitFor(() => expectPlot("Panel: EPCAM (n=2)", "EPCAM"));
  expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();

  // clearing goes straight back to the cell-type view
  await user.click(screen.getByTitle("Show all genes (cell-type view)"));
  expectPlot("Panel (n=2)", "cell types");

  // while KRT19 loads, the cell-type view and its title stay together
  await pickGene(user, "KRT19");
  expect(screen.getByText("Loading KRT19…")).toBeInTheDocument();
  expectPlot("Panel (n=2)", "cell types");

  await release("KRT19");
  await waitFor(() => expectPlot("Panel: KRT19 (n=2)", "KRT19"));
  expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
});

test("switching straight to another gene keeps the old plot and label until the new one arrives", async () => {
  const user = userEvent.setup();
  renderCohort();
  await screen.findByTestId("plot");

  await pickGene(user, "KRT19");
  await release("KRT19");
  await waitFor(() => expectPlot("Panel: KRT19 (n=2)", "KRT19"));

  await pickGene(user, "ALB");
  expect(screen.getByText("Loading ALB…")).toBeInTheDocument();
  expectPlot("Panel: KRT19 (n=2)", "KRT19");

  await release("ALB");
  await waitFor(() => expectPlot("Panel: ALB (n=2)", "ALB"));
  expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
});
