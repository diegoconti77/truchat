---
name: Add Page
repo: trustable-ai/templates
file: add-page.md
edited: false
---

# Step 1 — Create the Page

Add a React page `<PageName>` at the route `/<path>` showing <describe it>.

Requirements:

- Put the component under `src/`, static assets under `public/`.
- Register the route in the existing router and add a navigation entry.
- Make the layout responsive and consistent with the rest of the app.
- Keep the component modular and reuse the existing shared components.

Rules:

- The app uses `HashRouter`. Navigate with `Link`, `NavLink`, `Navigate` or
  `useNavigate` and logical paths such as `/login`. React Router adds the hash
  itself: never pass `#/login` to a router API and never use
  `<a href="/login">` for internal navigation.
- Do not create a backend server and do not start `vite`, `npm run dev` or
  `ops ide devel`. The managed watcher already serves the app.

---

# Step 2 — Connect the Page to the API

Requirements:

- Fetch data with relative URLs: `/api/my/v1/<resource>`. Never use an absolute
  host, an ingress URL or `OPS_APIHOST`.
- Show explicit loading, empty and error states.
- Update the UI reactively after every mutation — no page reloads.

---

# Step 3 — Forms and Authentication

Requirements:

- Give every form control a stable `id` and `name`, and associate each label
  with a matching `htmlFor`. Placeholders are not labels.
- If the page is protected, read the auth state from the auth provider/store.
- Login and registration must update the provider/store before navigating, so
  the protected-route guard sees the authenticated state in the same render
  cycle. Registration signs the user in immediately — never ask them to log in
  again.
- Persist only the opaque session token. On a full reload, hold an explicit
  auth loading state and validate the token through the backend `me` endpoint
  before rendering protected routes. A cached user object in `localStorage` is
  display data only: clear it with the token when validation fails.

---

# Step 4 — Validate

Requirements:

- Run the `react_validate` MCP tool and fix every error finding. Call
  `react_project_inspect` first if the project shape is unclear.
- Run the project typecheck and build.
- Check the exact changed route on `http://localhost:5173`. Use
  `vite.<domain>` only afterwards, and only if external routing matters.
- Do not clear caches or reinstall dependencies unless the failure says the
  dependencies are stale or missing.
