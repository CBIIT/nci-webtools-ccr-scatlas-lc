import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { RecoilRoot } from "recoil";
import App from "./app";

// plotly.js needs canvas/WebGL, which jsdom doesn't provide
vi.mock("react-plotly.js", () => ({ default: () => <div /> }));

function renderAt(path) {
  return render(
    <RecoilRoot>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </RecoilRoot>,
  );
}

test("renders the home page title", () => {
  renderAt("/");
  expect(
    screen.getByRole("heading", {
      level: 1,
      name: "Spatial and Single-Cell Atlas of Liver Cancer (scAtlasLC)",
    }),
  ).toBeInTheDocument();
});

test("renders the main menu", () => {
  renderAt("/");
  expect(screen.getByText("Single-Cell Atlas")).toBeInTheDocument();
  expect(screen.getByText("Spatial Atlas")).toBeInTheDocument();
  expect(screen.getByText("About")).toBeInTheDocument();
});

test("renders the about page", () => {
  renderAt("/about");
  expect(
    screen.getByRole("heading", { name: "Parameters" }),
  ).toBeInTheDocument();
});
