# My Builder Library

A personal library of reusable website and app blocks, with a drag-and-drop page builder. All generated content is meant to live in one dedicated Google Drive folder.

**Status:** early. The app is a clickable mockup with a simulated Google Drive. The Drive folder test is written but has not yet been run against a real Google account.

## What is here

| Path | What it is |
|---|---|
| `index.html` | The mockup, with a self-running demo. Download it and open it in a browser; nothing to install. |
| `drive-test/` | A small local page that checks the app can only work inside its own Drive folder. |
| `docs/Storage_Plan.pdf` | The brief, with decisions, verified Google Drive facts and next steps. |

## Run the Drive test

Needs [Node.js](https://nodejs.org). There are no packages to install.

```
node drive-test/server.mjs
```

Then open http://localhost:5173. You need a Google OAuth client ID; the setup steps are in the PDF, page 4. The page never needs the client secret, so keep it out of this repo.

Automated tests, against a simulated Drive:

```
node --test drive-test/drive.test.mjs
```

## Known limits of the mockup

- Nothing is saved to a real Drive.
- The React code it generates has not been compiled.
