# scAtlasLC client

React app built with [Vite](https://vite.dev). Requires Node 24.15 or newer.

| Command | What it does |
|---|---|
| `npm start` | Dev server on http://localhost:3000; `/api` is proxied to the backend on port 9000 |
| `npm run build` | Production build into `build/` |
| `npm run preview` | Serves the production build locally |
| `npm test` | Runs the tests (Vitest) |
| `npm run lint` | Runs ESLint |

The ESLint config is new and `npm run lint` still reports findings in code that predates it (unused variables, unescaped entities and a few others). Fix them in separate changes.
