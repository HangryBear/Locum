# Project guidance

- This is a dependency-light Electron app with a plain HTML/CSS/JavaScript renderer and no bundler. Avoid adding packages unless a concrete need justifies them.
- Keep changes within the relevant module: `renderer.js` owns dashboard state and UI behavior, `tax.js` owns tax estimates, `exports.js` owns exports, `styles.css` owns styling, and `file-store.js` owns account persistence and recovery.
- Preserve account JSON compatibility and backup-before-replacement behavior. Add or update focused tests for changes to stored data, imports, calculations, and exports.
- Tax figures are estimates with stated assumptions; don't silently change tax rates or imply they are authoritative.
- `package.json` has an explicit Electron `build.files` list. Include any new runtime asset there and update the project-file list in `README.md`.
- Run `npm test` for changes. On Windows, use `npm run package:win` to verify installer packaging; `npm start` launches the app for manual checks.
