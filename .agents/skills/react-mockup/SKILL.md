---
name: react-mockup
description: Use when asked to show an OpenChamber UI mockup, preview a proposed design before implementation, or compare visual variants. Render real React components and repository theme tokens in Chrome and show the resulting PNG, not a hand-built HTML imitation.
compatibility: OpenChamber checkout with installed dependencies, Node.js 24 or newer and Chrome on Linux or macOS.
---

# React mockups

For a mockup request, leave product files untouched. Use a temporary React Lab scene. The lab loads `packages/ui/src/index.css`, the project's PostCSS config and the default OpenChamber theme through `CSSVariableGenerator`. It does not read the user's live theme or run the app server.

1. Find the closest shipped UI in `packages/ui/src`. Import that component or compose its actual primitives, icons and typography classes. Follow `theme-system` and `openchamber-ui-guidance`. Use `settings-ui-patterns` for Settings. Avoid guessed colors, injected stylesheets and replicas of existing controls.
2. Start from [the example scene](assets/example.tsx). Save a trusted, self-contained `.tsx` or `.jsx` file under `/tmp/opencode` with a unique name. `@/` resolves to `packages/ui/src/`. Use synthetic props and local state. Supply providers as needed. The lab executes code, so review the scene before running it. Never load a user's data or credentials for a mockup.
3. Run [the screenshot script](scripts/render.mjs) from the repo root, substituting your scene path:

   ```sh
   node .agents/skills/react-mockup/scripts/render.mjs /tmp/opencode/my-scene.tsx
   ```

   Omit the argument to try the bundled example. Pass `-` to read TSX from stdin. The command prints one absolute PNG path on success and closes Chrome and Vite automatically. On failure fix the reported error and rerun.
4. Open the PNG with the image reader. Check the requested state, text, icons, clipping and whitespace. Adjust the scene and rerun until the image is ready. For variants, render each separately. Use a new image path for every revision so earlier replies keep their original screenshots.
5. Show the inspected PNG inline. In OpenChamber use `openchamber_render` with the complete absolute path as the literal `src` of a responsive `<img>`; the image is the mockup. Keep the PNG available after the reply. Remove your temporary scene when done. Label proposed UI as a preview, not a shipped change.

## Scene controls

- Set `theme` to `light` or `dark` and `viewport` to `[width, height]` in CSS pixels. Use a narrow viewport for a phone layout. For container queries, include the same `@container` wrapper as the original panel.
- Use `steps` to reach the target state. End with a visible `expect` selector or `text` assertion so the lab catches missing content. A `click` selector must identify exactly one element. Prefer assertions over sleeps.
- If a component requests `/api/...`, supply a synthetic response for that exact route in the scene, as in the example. An unexpected 404 means a fixture is missing. Do not point the scene at a live server.
- Tailwind scans the UI source tree. A utility used only in a temporary file may have no CSS. Reuse classes from the original component.
- For live interaction, before/after regression checks or a full application fixture, follow the [React Lab guide](../../../tools/react-lab/README.md) instead. A proposed scene does not prove that a product change works.
